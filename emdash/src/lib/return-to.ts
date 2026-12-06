/**
 * Where a guest may be sent back to after signing in.
 *
 * Guest sign-in (src/lib/guest/) carries the starting page through the OAuth
 * `state`; this validates it on the way in and again on the way out.
 */

/**
 * A same-origin, root-relative path, or null. Both the raw value and its
 * decoded form must be safe (so `/%2F/evil.example` can't become `//…`), and
 * never the CMS's own `/_emdash/` paths, so a crafted value can't steer anyone
 * into the admin or an API. Returns the normalized raw path, still encoded,
 * so validating it again (sign-in stores it, the callback re-checks it)
 * returns it unchanged.
 */
export function safeReturnTo(raw: string, origin: string): string | null {
	let decoded: string;
	try {
		decoded = decodeURIComponent(raw);
	} catch {
		return null;
	}
	// A path arrives as-is from the sign-in sheet; a fully encoded one (no
	// leading "/") is taken in its decoded form.
	const base = raw.startsWith("/") ? raw : decoded;
	for (const form of [base, decoded]) {
		if (!form.startsWith("/") || form.startsWith("//") || form.includes("\\")) return null;
	}
	let url: URL;
	let decodedUrl: URL;
	try {
		url = new URL(base, origin);
		decodedUrl = new URL(decoded, origin);
	} catch {
		return null;
	}
	if (url.origin !== origin || decodedUrl.origin !== origin) return null;
	const admin = (path: string) => path === "/_emdash" || path.startsWith("/_emdash/");
	if (admin(url.pathname) || admin(decodedUrl.pathname)) return null;
	// Normalizing can turn "/.//host" into "//host" (protocol-relative): check the result too.
	const out = url.pathname + url.search + url.hash;
	if (!out.startsWith("/") || out.startsWith("//") || out.includes("\\")) return null;
	return out;
}
