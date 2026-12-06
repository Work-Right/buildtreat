/**
 * Stand-in for `@svelte-atproto/oauth/client` on the EmDash site, so the live
 * site's sign-in sheet and status strip work unchanged. Sign-in goes through
 * EmDash's Atmosphere Login, carrying the current page as `returnTo` (see
 * src/middleware.ts); sign-out destroys the EmDash session.
 */

export interface LoginOptions {
	/** Kept for signature compatibility; EmDash's login route is fixed. */
	loginPath?: string;
	/** Come back to this page after signing in. Default true. */
	saveReturnTo?: boolean;
}
export interface LogoutOptions {
	logoutPath?: string;
}

const LOGIN = "/_emdash/api/auth/atproto/login";
const LOGOUT = "/_emdash/api/auth/logout";

function errorMessage(body: unknown, fallback: string): string {
	const msg = (body as { error?: { message?: unknown } } | null)?.error?.message;
	return typeof msg === "string" && msg ? msg : fallback;
}

/** Start Atmosphere Login, then send the browser to the guest's PDS. */
export async function login(handle: string, options: LoginOptions = {}): Promise<void> {
	const clean = handle.trim().replace(/^@/, "");
	if (!clean) throw new Error("Enter your handle");
	const returnTo = options.saveReturnTo === false ? undefined : location.pathname + location.search;
	const res = await fetch(LOGIN, {
		method: "POST",
		headers: { "content-type": "application/json", "X-EmDash-Request": "1" },
		body: JSON.stringify({ handle: clean, returnTo }),
	});
	const body: unknown = await res.json().catch(() => null);
	const url = (body as { data?: { url?: unknown } } | null)?.data?.url;
	if (!res.ok || typeof url !== "string") throw new Error(errorMessage(body, "Sign-in failed — try again"));
	location.assign(url);
}

/** End the EmDash session and reload the home page. */
export async function logout(_options: LogoutOptions = {}): Promise<void> {
	const res = await fetch(LOGOUT, { method: "POST", headers: { "X-EmDash-Request": "1" } });
	if (!res.ok) throw new Error("Sign-out failed — try again");
	location.assign("/");
}

/** Atmosphere Login has no account-creation flow; nothing in the shared UI calls this. */
export async function signup(): Promise<void> {
	throw new Error("Creating an account isn't available here — sign in with an existing atproto account.");
}
