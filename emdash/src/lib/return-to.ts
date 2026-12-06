/**
 * Where a guest may be sent back to after signing in.
 *
 * Guest sign-in (src/lib/guest/) carries the starting page through the OAuth
 * `state`; this validates it on the way in and again on the way out.
 */

/**
 * A same-origin, root-relative path, or null. Validates the decoded value (the
 * one we redirect to), and never the CMS's own `/_emdash/` paths, so a crafted
 * value can't steer anyone into the admin or an API.
 */
export function safeReturnTo(raw: string, origin: string): string | null {
	let decoded: string;
	try {
		decoded = decodeURIComponent(raw);
	} catch {
		return null;
	}
	if (!decoded.startsWith("/") || decoded.startsWith("//") || decoded.includes("\\")) return null;
	let url: URL;
	try {
		url = new URL(decoded, origin);
	} catch {
		return null;
	}
	if (url.origin !== origin) return null;
	if (url.pathname === "/_emdash" || url.pathname.startsWith("/_emdash/")) return null;
	return decoded;
}
