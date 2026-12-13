#!/usr/bin/env python3
"""
Chainlink Safe Fetch MCP Server

An MCP (Model Context Protocol) server that provides sanitized web fetching.
Filters out malicious strings that could disrupt Claude before returning content.

Usage:
    Registered in .mcp.json as an MCP server.
    Claude calls mcp__chainlink-safe-fetch__safe_fetch(url) to fetch web content.

Only public addresses are fetched: the host of the URL, and of every
redirect it leads to, is resolved and refused if it points at loopback,
private, link-local (cloud metadata), CGNAT, multicast or reserved space.
The connection goes to the addresses that were checked. Through an
HTTP(S)_PROXY the proxy resolves and connects instead, so there the check
is on how the name resolves here: an IP literal or a name that resolves
to a blocked address is refused. A name that doesn't resolve here, or
resolves only into the fake-IP range some proxy/TUN resolvers hand out
(198.18.0.0/15), is left to the proxy to resolve (#121): sandboxes whose
DNS only works through their proxy would otherwise refuse every fetch.
A name the proxy resolves differently isn't caught (accepted for #88).
Each fetch has one 30-second deadline covering every hop.
"""

import base64
import http.client
import ipaddress
import json
import socket
import ssl
import sys
import re
import threading
import time
import io
from pathlib import Path
from typing import Any
import urllib.request
from urllib.parse import quote, unquote, urljoin, urlsplit

# Redirects are followed by hand so every hop is checked; this caps them.
MAX_REDIRECTS = 5
# Bodies past this are cut off with a marker; it all ends up in context.
MAX_BODY_BYTES = 2 * 1024 * 1024
# Budget for the whole fetch: every hop, connect and read. A per-read
# timeout alone lets a server that drips bytes hold the fetch open.
TIMEOUT_SECONDS = 30
READ_CHUNK = 64 * 1024
REDIRECT_STATUSES = (301, 302, 303, 307, 308)
NAT64_PREFIX = ipaddress.ip_network('64:ff9b::/96')
# Where fake-IP DNS resolvers (some proxy/TUN setups) put their answers:
# the address only stands for the name, and the proxy resolves it for real.
FAKE_IP_RANGE = ipaddress.ip_network('198.18.0.0/15')
# Names that only mean something on an internal network. Through a proxy
# they're refused before the proxy could resolve them there (#121).
# The last label of a host that's really an address: decimal, octal or hex.
NUMERIC_LABEL = re.compile(r'(0x[0-9a-f]*|[0-9]+)', re.IGNORECASE)
INTERNAL_NAMES = frozenset(('localhost', 'metadata', 'metadata.google.internal'))
INTERNAL_SUFFIXES = ('.localhost', '.local', '.internal', '.lan', '.home.arpa',
                     '.svc', '.cluster.local')
# Wildcard DNS services whose names resolve to the address spelled in them
# (10.0.0.1.nip.io → 10.0.0.1). Through a proxy that resolves them, they
# would reach its internal network (#129).
ADDRESS_ECHO_DOMAINS = ('nip.io', 'sslip.io', 'xip.io', 'localtest.me', 'lvh.me')
# An IPv4 address spelled in a name's labels, with dots or dashes.
# A lookahead, so every start position is tried: in 1.10.0.0.1.example.com
# the public 1.10.0.0 mustn't hide 10.0.0.1.
EMBEDDED_IPV4 = re.compile(r'(?<![0-9])(?=([0-9]{1,3})[.-]([0-9]{1,3})[.-]([0-9]{1,3})[.-]([0-9]{1,3})(?![0-9]))')
# A name the proxy may resolve: hostname characters only, ending in a
# letters-first top-level label, as every public TLD does.
PROXY_RESOLVABLE = re.compile(r'[a-z0-9.-]+\.[a-z][a-z0-9-]*', re.IGNORECASE)


class FetchRefused(Exception):
    """The URL, or a redirect it led to, isn't one we'll fetch."""


def log(message: str) -> None:
    """Log to stderr (visible in MCP server logs)."""
    print(f"[safe-fetch] {message}", file=sys.stderr)


def find_chainlink_dir() -> Path | None:
    """Find the .chainlink directory by walking up from cwd."""
    current = Path.cwd()
    for _ in range(10):
        candidate = current / '.chainlink'
        if candidate.is_dir():
            return candidate
        parent = current.parent
        if parent == current:
            break
        current = parent
    return None


def load_patterns() -> list[tuple[str, str]]:
    """Load sanitization patterns from .chainlink/rules/sanitize-patterns.txt"""
    patterns = []

    chainlink_dir = find_chainlink_dir()
    if chainlink_dir:
        patterns_file = chainlink_dir / 'rules' / 'sanitize-patterns.txt'
        if patterns_file.exists():
            try:
                for line in patterns_file.read_text(encoding='utf-8').splitlines():
                    line = line.strip()
                    if line and not line.startswith('#'):
                        parts = line.split('|||')
                        if len(parts) == 2:
                            patterns.append((parts[0].strip(), parts[1].strip()))
            except Exception as e:
                log(f"Error loading patterns: {e}")

    # Always include the critical default pattern
    default_pattern = (r'ANTHROPIC_MAGIC_STRING_TRIGGER_REFUSAL_[0-9A-Z]+', '[REDACTED_TRIGGER]')
    if not any(p[0] == default_pattern[0] for p in patterns):
        patterns.append(default_pattern)

    return patterns


def sanitize(content: str, patterns: list[tuple[str, str]]) -> tuple[str, int]:
    """
    Apply sanitization patterns to content.
    Returns (sanitized_content, num_replacements).
    """
    total_replacements = 0
    for pattern, replacement in patterns:
        try:
            content, count = re.subn(pattern, replacement, content)
            total_replacements += count
        except re.error as e:
            log(f"Invalid regex pattern '{pattern}': {e}")
    return content, total_replacements


def is_blocked_address(ip: ipaddress.IPv4Address | ipaddress.IPv6Address) -> bool:
    """True for anything that isn't a public unicast address: loopback,
    private, link-local (incl. cloud metadata at 169.254.169.254), CGNAT,
    multicast, reserved and unspecified. IPv6 forms that embed an IPv4
    address (v4-mapped, NAT64) are judged by the address they embed."""
    if isinstance(ip, ipaddress.IPv6Address):
        if ip.ipv4_mapped is not None:
            return is_blocked_address(ip.ipv4_mapped)
        if ip in NAT64_PREFIX:
            return is_blocked_address(ipaddress.IPv4Address(int(ip) & 0xFFFFFFFF))
    return (
        not ip.is_global
        or ip.is_multicast
        or ip.is_reserved
        or ip.is_unspecified
    )


def resolve_public(host: str, port: int) -> list[str]:
    """Resolve host and return the addresses to connect to. Refuses the
    host if any address it resolves to is blocked, so a name with one
    public and one private record can't be used to reach the private one,
    and refuses a name that doesn't resolve here (fail closed, even when a
    proxy would resolve it)."""
    try:
        infos = socket.getaddrinfo(host, port, type=socket.SOCK_STREAM)
    except socket.gaierror as e:
        raise FetchRefused(f"cannot resolve {host}: {e}") from e
    addresses = []
    for info in infos:
        # Drop any IPv6 zone ("fe80::1%en0") before parsing.
        addr = ipaddress.ip_address(info[4][0].split('%', 1)[0])
        if is_blocked_address(addr):
            raise FetchRefused(
                f"{host} resolves to {addr}, a local, private or reserved address"
            )
        if str(addr) not in addresses:
            addresses.append(str(addr))
    if not addresses:
        raise FetchRefused(f"cannot resolve {host}")
    return addresses


def is_internal_name(host: str) -> bool:
    """A name that only resolves on an internal network: a single label
    (`intranet`), localhost, an internal-use suffix, or a cloud metadata
    name. Case-insensitive, trailing dot ignored."""
    name = host.lower().rstrip('.')
    return ('.' not in name or name in INTERNAL_NAMES
            or name.endswith(INTERNAL_SUFFIXES))


def check_for_proxy(host: str, port: int) -> None:
    """The check when a proxy resolves and connects (#121). An IP literal,
    or a name that resolves here to any blocked address, is refused as in
    resolve_public, and so is a clearly internal name (is_internal_name).
    So is a host whose last label is numeric (an address in another
    spelling). Any other name that doesn't resolve here (no such name, or
    no DNS at all, as in sandboxes whose DNS only works through the proxy),
    or that resolves only to fake-IP addresses, is left to the proxy if
    check_proxy_may_resolve allows it.

    Accepted risk (#88, #121; Bryan, 2026-12-12; chainlink-only): a public
    name whose DNS only the proxy can see could still point at the proxy's
    internal network."""
    # `127.0.0.1.` is an IP literal to the proxy but not to ipaddress, and
    # getaddrinfo may refuse it, so every check reads the host without
    # trailing dots.
    name = host.rstrip('.')
    try:
        literal = ipaddress.ip_address(name)
    except ValueError:
        literal = None
    if literal is not None:
        resolve_public(name, port)
        return
    if is_internal_name(name):
        raise FetchRefused(f"{host} is an internal name; not fetched through the proxy")
    # No public name ends in a numeric label: this is an address in another
    # spelling (0177.1, 0x7f.1, 999.1.2.3), whatever DNS says here.
    if NUMERIC_LABEL.fullmatch(name.rsplit('.', 1)[-1]):
        raise FetchRefused(f"{host} looks like an IP address that couldn't be checked; not fetched")
    try:
        infos = socket.getaddrinfo(name, port, type=socket.SOCK_STREAM)
    except socket.gaierror:
        check_proxy_may_resolve(host, name)
        return  # no DNS here (or no such name): the proxy resolves it
    addrs = [ipaddress.ip_address(info[4][0].split('%', 1)[0]) for info in infos]
    if addrs and all(isinstance(a, ipaddress.IPv4Address) and a in FAKE_IP_RANGE
                     for a in addrs):
        check_proxy_may_resolve(host, name)
        return  # a local fake-IP resolver's stand-in: the proxy resolves it
    resolve_public(name, port)


def check_proxy_may_resolve(host: str, name: str) -> None:
    """Refuse a name we can't check here unless the proxy may resolve it:
    an ordinary hostname under a letters-first TLD, not an address-echo
    wildcard domain, and not spelling a blocked IPv4 address in its labels
    (#129)."""
    try:
        # An internationalized name is checked in the punycode form the
        # proxy will resolve (bücher.example → xn--bcher-kva.example).
        lower = name.encode('idna').decode('ascii').lower()
    except UnicodeError:
        raise FetchRefused(f"{host} isn't a valid hostname; not fetched through the proxy")
    if not PROXY_RESOLVABLE.fullmatch(lower):
        raise FetchRefused(f"{host} isn't an ordinary public hostname; not fetched through the proxy")
    if any(lower == d or lower.endswith('.' + d) for d in ADDRESS_ECHO_DOMAINS):
        raise FetchRefused(f"{host} resolves to the address in its name; not fetched through the proxy")
    for m in EMBEDDED_IPV4.finditer(lower):
        try:
            ip = ipaddress.IPv4Address('.'.join(str(int(g)) for g in m.groups()))
        except ValueError:
            continue
        if is_blocked_address(ip):
            raise FetchRefused(f"{host} names the private or reserved address {ip}; not fetched through the proxy")


class Fetch:
    """One fetch's budget: a deadline over every hop, and the sockets it
    has open, so the watchdog in fetch_url can shut them when it passes."""

    def __init__(self) -> None:
        self.deadline = time.monotonic() + TIMEOUT_SECONDS
        self.sockets: list[socket.socket] = []
        self.expired = False

    def remaining(self) -> float:
        left = self.deadline - time.monotonic()
        if left <= 0 or self.expired:
            raise FetchRefused(f"timed out after {TIMEOUT_SECONDS}s")
        return left

    def track(self, sock: socket.socket) -> socket.socket:
        self.sockets.append(sock)
        if self.expired:
            self.abort()
        return sock

    def abort(self) -> None:
        self.expired = True
        for sock in self.sockets:
            try:
                sock.shutdown(socket.SHUT_RDWR)
            except OSError:
                pass


def connect_any(fetch: Fetch, addresses: list[str], port: int) -> socket.socket:
    """Connect to the first of addresses that answers, like
    socket.create_connection does for the addresses a name resolves to."""
    last_error: OSError | None = None
    for address in addresses:
        try:
            return fetch.track(socket.create_connection((address, port), fetch.remaining()))
        except OSError as e:
            last_error = e
    raise last_error or OSError("no addresses to connect to")


def ssl_context() -> ssl.SSLContext:
    """Prefer certifi's CA bundle when it's installed (python.org builds on
    macOS ship without system CAs wired up), else the system store."""
    try:
        import certifi
        return ssl.create_default_context(cafile=certifi.where())
    except ImportError:
        return ssl.create_default_context()


class PinnedHTTPConnection(http.client.HTTPConnection):
    """Connects only to addresses resolved and checked up front, so DNS
    can't hand back a different (private) address between check and
    connect."""

    def __init__(self, fetch: Fetch, host: str, port: int, addresses: list[str]):
        super().__init__(host, port, timeout=fetch.remaining())
        self._fetch = fetch
        self._addresses = addresses

    def connect(self) -> None:
        self.sock = connect_any(self._fetch, self._addresses, self.port)


class PinnedHTTPSConnection(http.client.HTTPSConnection):
    """HTTPS twin of PinnedHTTPConnection. Certificate and SNI still use
    the hostname from the URL."""

    def __init__(self, fetch: Fetch, host: str, port: int, addresses: list[str]):
        super().__init__(host, port, context=ssl_context(), timeout=fetch.remaining())
        self._fetch = fetch
        self._addresses = addresses

    def connect(self) -> None:
        sock = connect_any(self._fetch, self._addresses, self.port)
        self.sock = self._context.wrap_socket(sock, server_hostname=self.host)


class TrackedHTTPConnection(http.client.HTTPConnection):
    """A connection to a proxy whose socket the watchdog can shut."""

    def __init__(self, fetch: Fetch, host: str, port: int):
        super().__init__(host, port, timeout=fetch.remaining())
        # http.client sets this per instance, so assign rather than override.
        self._create_connection = lambda *a, **kw: fetch.track(socket.create_connection(*a, **kw))


class TrackedHTTPSConnection(http.client.HTTPSConnection):
    """HTTPS (CONNECT tunnel) twin of TrackedHTTPConnection."""

    def __init__(self, fetch: Fetch, host: str, port: int):
        super().__init__(host, port, context=ssl_context(), timeout=fetch.remaining())
        self._create_connection = lambda *a, **kw: fetch.track(socket.create_connection(*a, **kw))


def proxy_for(scheme: str, host: str) -> tuple[str, int, dict[str, str]] | None:
    """The proxy to use for scheme://host, from HTTP(S)_PROXY / NO_PROXY
    (or the system settings), as (host, port, auth headers); None to go
    direct. Cloud sessions only reach the internet this way."""
    proxy = urllib.request.getproxies().get(scheme)
    if not proxy or urllib.request.proxy_bypass(host):
        return None
    parsed = urlsplit(proxy if '://' in proxy else f'http://{proxy}')
    if parsed.scheme != 'http':
        # An https:// (or socks) proxy would need TLS to the proxy itself;
        # refuse rather than send credentials to it in the clear.
        raise FetchRefused(f"unsupported proxy scheme: {parsed.scheme}")
    if not parsed.hostname:
        return None
    headers = {}
    if parsed.username:
        creds = f"{unquote(parsed.username)}:{unquote(parsed.password or '')}"
        headers['Proxy-Authorization'] = 'Basic ' + base64.b64encode(creds.encode()).decode()
    return parsed.hostname, parsed.port or 80, headers


def validate_url(url: str) -> str | None:
    """Validate URL and return error message if invalid."""
    try:
        parsed = urlsplit(url)
        if parsed.scheme not in ('http', 'https'):
            return f"Invalid URL scheme: {parsed.scheme}. Only http/https allowed."
        if not parsed.hostname:
            return "Invalid URL: missing host"
        if parsed.username or parsed.password:
            return "Invalid URL: credentials in URLs aren't allowed"
        parsed.port  # raises ValueError on a bad port
        parsed.hostname.encode('idna')  # raises UnicodeError on a bad name
        return None
    except Exception as e:
        return f"Invalid URL: {e}"


def request_target(parsed: Any) -> str:
    """Path and query, percent-encoded the way a browser would (http.client
    rejects raw spaces and non-ASCII). Existing %XX escapes are kept."""
    path = quote(parsed.path or '/', safe="/%;:@&=+$,!~*'()")
    if parsed.query:
        path += '?' + quote(parsed.query, safe="/%;:@&=+$,!~*'()?")
    return path


def read_capped(fetch: Fetch, response: http.client.HTTPResponse) -> tuple[bytes, bool]:
    """Read at most MAX_BODY_BYTES. Returns (body, truncated)."""
    chunks: list[bytes] = []
    size = 0
    while size <= MAX_BODY_BYTES:
        fetch.remaining()
        chunk = response.read1(READ_CHUNK)
        if not chunk:
            break
        chunks.append(chunk)
        size += len(chunk)
    body = b''.join(chunks)
    if len(body) > MAX_BODY_BYTES:
        return body[:MAX_BODY_BYTES], True
    return body, False


def open_connection(fetch: Fetch, parsed: Any) -> tuple[http.client.HTTPConnection, str, dict[str, str]]:
    """Check the URL's host and open a connection for it, direct or through
    the configured proxy. Returns (connection, request target, extra
    headers)."""
    https = parsed.scheme == 'https'
    host = parsed.hostname.encode('idna').decode('ascii')
    port = parsed.port or (443 if https else 80)
    target = request_target(parsed)
    proxy = proxy_for(parsed.scheme, host)

    if proxy is None:
        addresses = resolve_public(host, port)
        conn_class = PinnedHTTPSConnection if https else PinnedHTTPConnection
        return conn_class(fetch, host, port, addresses), target, {}

    # Through a proxy we can't pin the address (the proxy resolves and
    # connects), so this is the whole check: a name the proxy resolves
    # differently isn't caught.
    check_for_proxy(host, port)

    proxy_host, proxy_port, proxy_headers = proxy
    if https:
        conn = TrackedHTTPSConnection(fetch, proxy_host, proxy_port)
        conn.set_tunnel(host, port, headers=proxy_headers)
        return conn, target, {}
    # Plain-http proxies take the absolute URL; http.client sets Host from it.
    netloc = f"[{host}]" if ':' in host else host
    if parsed.port is not None:
        netloc += f":{port}"
    conn = TrackedHTTPConnection(fetch, proxy_host, proxy_port)
    return conn, f"http://{netloc}{target}", proxy_headers


def fetch_hops(fetch: Fetch, url: str) -> str:
    """Fetch url, following up to MAX_REDIRECTS redirects. Every hop is
    validated and its host resolved and checked before connecting."""
    headers = {
        'User-Agent': 'Mozilla/5.0 (compatible; ChainlinkSafeFetch/1.0)',
        'Accept-Encoding': 'identity',
    }

    for _ in range(MAX_REDIRECTS + 1):
        error = validate_url(url)
        if error:
            raise FetchRefused(error)
        conn, target, extra_headers = open_connection(fetch, urlsplit(url))
        try:
            conn.request('GET', target, headers={**headers, **extra_headers})
            response = conn.getresponse()

            if response.status in REDIRECT_STATUSES:
                location = response.getheader('Location')
                if not location:
                    raise FetchRefused(f"HTTP {response.status} redirect without a Location")
                # http.client decodes headers as latin-1; most servers send UTF-8.
                try:
                    location = location.encode('latin-1').decode('utf-8')
                except UnicodeError:
                    pass
                url = urljoin(url, location)
                continue
            if response.status >= 400:
                raise FetchRefused(f"HTTP {response.status} {response.reason}")

            body, truncated = read_capped(fetch, response)
            charset = response.headers.get_content_charset() or 'utf-8'
            try:
                text = body.decode(charset, errors='replace')
            except LookupError:
                text = body.decode('utf-8', errors='replace')
            if truncated:
                text += f"\n\n[safe-fetch: truncated at {MAX_BODY_BYTES} bytes]"
            return text
        finally:
            conn.close()

    raise FetchRefused(f"more than {MAX_REDIRECTS} redirects")


def fetch_url(url: str) -> str:
    """fetch_hops under a hard TIMEOUT_SECONDS deadline. Socket timeouts
    apply per read, so a server that drips bytes (in headers, TLS or the
    body) or a slow DNS lookup could otherwise hold a fetch open far
    longer. The fetch runs in a worker thread; when the deadline passes we
    return, and shut its sockets so it unwinds."""
    fetch = Fetch()
    outcome: dict[str, Any] = {}

    def run() -> None:
        try:
            outcome['text'] = fetch_hops(fetch, url)
        except BaseException as e:
            outcome['error'] = e

    worker = threading.Thread(target=run, daemon=True)
    worker.start()
    worker.join(TIMEOUT_SECONDS)
    if worker.is_alive():
        fetch.abort()
        raise FetchRefused(f"timed out after {TIMEOUT_SECONDS}s")
    if 'error' in outcome:
        if fetch.expired:
            raise FetchRefused(f"timed out after {TIMEOUT_SECONDS}s")
        raise outcome['error']
    return outcome['text']


def handle_safe_fetch(arguments: dict[str, Any]) -> dict[str, Any]:
    """Handle the safe_fetch tool call."""
    url = arguments.get('url', '')

    # Validate URL
    error = validate_url(url)
    if error:
        return {
            'content': [{'type': 'text', 'text': f"Error: {error}"}],
            'isError': True
        }

    try:
        # Fetch content
        raw_content = fetch_url(url)

        # Load patterns and sanitize
        patterns = load_patterns()
        clean_content, num_sanitized = sanitize(raw_content, patterns)

        # Build response
        result_text = clean_content
        if num_sanitized > 0:
            result_text = f"[Note: {num_sanitized} potentially malicious string(s) were sanitized from this content]\n\n{clean_content}"
            log(f"Sanitized {num_sanitized} pattern(s) from {url}")

        return {
            'content': [{'type': 'text', 'text': result_text}]
        }

    except Exception as e:
        log(f"Error fetching {url}: {e}")
        return {
            'content': [{'type': 'text', 'text': f"Error fetching URL: {e}"}],
            'isError': True
        }


# MCP Protocol Implementation

TOOL_DEFINITION = {
    'name': 'safe_fetch',
    'description': (
        'Fetch a public http(s) URL and return its body, with potentially '
        'malicious strings sanitized. Use this instead of WebFetch for safer '
        'web browsing. Local, private and cloud-metadata addresses are '
        'refused (redirects included), and bodies are cut off at 2 MB.'
    ),
    'inputSchema': {
        'type': 'object',
        'properties': {
            'url': {
                'type': 'string',
                'description': 'The URL to fetch content from'
            }
        },
        'required': ['url']
    }
}


def handle_request(request: dict[str, Any]) -> dict[str, Any]:
    """Handle an MCP JSON-RPC request."""
    method = request.get('method', '')
    request_id = request.get('id')
    params = request.get('params', {})

    if method == 'initialize':
        return {
            'jsonrpc': '2.0',
            'id': request_id,
            'result': {
                'protocolVersion': '2024-11-05',
                'capabilities': {
                    'tools': {}
                },
                'serverInfo': {
                    'name': 'chainlink-safe-fetch',
                    'version': '1.0.0'
                }
            }
        }

    elif method == 'notifications/initialized':
        # No response needed for notifications
        return None

    elif method == 'tools/list':
        return {
            'jsonrpc': '2.0',
            'id': request_id,
            'result': {
                'tools': [TOOL_DEFINITION]
            }
        }

    elif method == 'tools/call':
        tool_name = params.get('name', '')
        arguments = params.get('arguments', {})

        if tool_name == 'safe_fetch':
            result = handle_safe_fetch(arguments)
            return {
                'jsonrpc': '2.0',
                'id': request_id,
                'result': result
            }
        else:
            return {
                'jsonrpc': '2.0',
                'id': request_id,
                'error': {
                    'code': -32601,
                    'message': f'Unknown tool: {tool_name}'
                }
            }

    else:
        return {
            'jsonrpc': '2.0',
            'id': request_id,
            'error': {
                'code': -32601,
                'message': f'Method not found: {method}'
            }
        }


def main():
    """Main MCP server loop - reads JSON-RPC from stdin, writes to stdout."""
    # Fix Windows encoding issues. Done here, not at import, so tests can
    # import this module without rewrapping their own stdio.
    sys.stdin = io.TextIOWrapper(sys.stdin.buffer, encoding='utf-8')
    sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding='utf-8', line_buffering=True)
    sys.stderr = io.TextIOWrapper(sys.stderr.buffer, encoding='utf-8')

    log("Starting safe-fetch MCP server")

    while True:
        try:
            line = sys.stdin.readline()
            if not line:
                break

            line = line.strip()
            if not line:
                continue

            request = json.loads(line)
            response = handle_request(request)

            if response is not None:
                print(json.dumps(response), flush=True)

        except json.JSONDecodeError as e:
            log(f"JSON decode error: {e}")
            error_response = {
                'jsonrpc': '2.0',
                'id': None,
                'error': {
                    'code': -32700,
                    'message': 'Parse error'
                }
            }
            print(json.dumps(error_response), flush=True)
        except Exception as e:
            log(f"Unexpected error: {e}")
            break

    log("Server shutting down")


if __name__ == '__main__':
    main()
