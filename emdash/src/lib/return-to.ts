/**
 * Send a visitor back to the page where they started signing in.
 *
 * Atmosphere Login (`@emdash-cms/auth-atproto`) always redirects a successful
 * callback to `/_emdash/admin`, the CMS admin, which is useless to a guest.
 * Until the upstream proposal (docs/upstream/emdash-atproto-visitor-sign-in.md)
 * lands, the site middleware does what the live site's `returnToFix` does:
 * - On the login POST, read an optional `returnTo` from the JSON body (EmDash's
 *   schema ignores unknown keys). If the login succeeded, store the validated
 *   path in a short-lived HttpOnly cookie.
 * - On the callback, when the redirect is exactly `/_emdash/admin`, replace it
 *   with the stored path. Always clear the cookie.
 */

export const LOGIN_PATH = "/_emdash/api/auth/atproto/login";
export const CALLBACK_PATH = "/_emdash/api/auth/atproto/callback";
export const ADMIN_PATH = "/_emdash/admin";
export const RETURN_TO_COOKIE = "abr_return_to";

export const isLogin = (method: string, pathname: string) => method === "POST" && pathname === LOGIN_PATH;
export const isCallback = (method: string, pathname: string) => method === "GET" && pathname === CALLBACK_PATH;

/**
 * A same-origin, root-relative path a guest may land on, or null. Validates the
 * decoded value (the one we redirect to), and never the CMS's own `/_emdash/`
 * paths, so the cookie can't be used to steer anyone into the admin or an API.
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

export function readCookie(header: string | null, name: string): string | null {
	if (!header) return null;
	for (const part of header.split(";")) {
		const eq = part.indexOf("=");
		if (eq > 0 && part.slice(0, eq).trim() === name) return part.slice(eq + 1).trim();
	}
	return null;
}

function cookie(value: string, maxAge: number, secure: boolean): string {
	return `${RETURN_TO_COOKIE}=${value}; Path=/; HttpOnly; SameSite=Lax;${secure ? " Secure;" : ""} Max-Age=${maxAge}`;
}

/** Response headers can be immutable (e.g. from `redirect()`): copy before editing. */
function editable(res: Response): Response {
	return new Response(res.body, { status: res.status, statusText: res.statusText, headers: new Headers(res.headers) });
}

/** After the login POST: remember a safe `returnTo` if the login started. */
export function afterLogin(res: Response, returnTo: string | null, origin: string, secure: boolean): Response {
	const safe = res.ok && returnTo ? safeReturnTo(returnTo, origin) : null;
	if (!safe) return res;
	const out = editable(res);
	out.headers.append("set-cookie", cookie(encodeURIComponent(safe), 600, secure));
	return out;
}

/** After the callback: swap the admin redirect for the saved page, and clear the cookie. */
export function afterCallback(res: Response, stored: string | null, origin: string, secure: boolean): Response {
	if (stored === null) return res;
	const out = editable(res);
	const target = safeReturnTo(stored, origin);
	if (target && res.status >= 300 && res.status < 400 && res.headers.get("location") === ADMIN_PATH) {
		out.headers.set("location", target);
	}
	out.headers.append("set-cookie", cookie("", 0, secure));
	return out;
}
