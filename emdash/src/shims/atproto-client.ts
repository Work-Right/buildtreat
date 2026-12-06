/**
 * Stand-in for `@svelte-atproto/oauth/client` on the EmDash site, so the live
 * site's sign-in sheet and status strip work unchanged. Guests sign in with the
 * site's own identity-only atproto OAuth (src/lib/guest/), carrying the
 * current page as `returnTo`; sign-out ends the guest session.
 */

export interface LoginOptions {
	/** Kept for signature compatibility; the guest login route is fixed. */
	loginPath?: string;
	/** Come back to this page after signing in. Default true. */
	saveReturnTo?: boolean;
}
export interface LogoutOptions {
	logoutPath?: string;
}

const LOGIN = "/oauth/login";
const LOGOUT = "/oauth/logout";

function errorMessage(body: unknown, fallback: string): string {
	const msg = (body as { error?: unknown } | null)?.error;
	return typeof msg === "string" && msg ? msg : fallback;
}

/** Start guest sign-in, then send the browser to the guest's PDS. */
export async function login(handle: string, options: LoginOptions = {}): Promise<void> {
	const clean = handle.trim().replace(/^@/, "");
	if (!clean) throw new Error("Enter your handle");
	const returnTo = options.saveReturnTo === false ? undefined : location.pathname + location.search;
	const res = await fetch(LOGIN, {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify({ handle: clean, returnTo }),
	});
	const body: unknown = await res.json().catch(() => null);
	const url = (body as { url?: unknown } | null)?.url;
	if (!res.ok || typeof url !== "string") throw new Error(errorMessage(body, "Sign-in failed — try again"));
	location.assign(url);
}

/** End the guest session and reload the home page. */
export async function logout(_options: LogoutOptions = {}): Promise<void> {
	const res = await fetch(LOGOUT, { method: "POST" });
	if (!res.ok) throw new Error("Sign-out failed — try again");
	location.assign("/");
}

/** Guest sign-in has no account-creation flow; nothing in the shared UI calls this. */
export async function signup(): Promise<void> {
	throw new Error("Creating an account isn't available here — sign in with an existing atproto account.");
}
