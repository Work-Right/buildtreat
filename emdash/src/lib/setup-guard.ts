/**
 * Contributors must never take EmDash's first-admin path. The atproto login
 * makes the first allowed sign-in the Admin while `emdash:setup_complete` is
 * unset, and the DID isn't known until the callback has run. So when this
 * build admits contributors, every Atmosphere sign-in route is refused until
 * setup is complete. To set up a fresh database, deploy with
 * `CONTRIBUTOR_DIDS=` (organizers only), then add contributors.
 * Fails closed: setup state that can't be read counts as incomplete.
 */
/**
 * Every route `@emdash-cms/auth-atproto` adds that can sign someone in or
 * create the first admin: anything under its auth prefix (login, callback,
 * and whatever a later version adds) and its setup route. The only other one
 * is the static client-metadata document.
 */
const AUTH_PREFIX = "/_emdash/api/auth/atproto";
const SETUP_ROUTE = "/_emdash/api/setup/atproto-admin";

const covered = (p: string): boolean =>
	p === AUTH_PREFIX || p.startsWith(`${AUTH_PREFIX}/`) || p === SETUP_ROUTE || p.startsWith(`${SETUP_ROUTE}/`);

/**
 * A path as a router would see it: percent-decoded, repeated slashes
 * collapsed, `.`/`..` resolved, lowercased, no trailing slash. Null when it
 * can't be decoded (callers fail closed).
 */
export function normalizePath(path: string): string | null {
	let decoded: string;
	try {
		decoded = decodeURIComponent(path);
	} catch {
		return null;
	}
	const out: string[] = [];
	for (const seg of decoded.replace(/\\/g, "/").split("/")) {
		if (!seg || seg === ".") continue;
		if (seg === "..") out.pop();
		else out.push(seg);
	}
	return `/${out.join("/")}`.toLowerCase();
}

/**
 * Whether a request is for an Atmosphere sign-in route. Checks the route
 * Astro matched (`routePattern`, immune to encoding tricks) and, as a
 * backstop, the normalized path. A path that can't be decoded, or that still
 * holds `%` under the auth or setup APIs, counts as one (fail closed).
 */
export function isAtmosphereRequest(input: { path: string; routePattern?: string }): boolean {
	if (input.routePattern && covered(input.routePattern.toLowerCase())) return true;
	const p = normalizePath(input.path);
	if (p === null) return true;
	if (covered(p)) return true;
	return p.includes("%") && (p.startsWith("/_emdash/api/auth") || p.startsWith("/_emdash/api/setup"));
}

/** Path-only form, for callers without a matched route. */
export const isAtmospherePath = (path: string): boolean => isAtmosphereRequest({ path });

export const isSetupComplete = (value: unknown): boolean => value === true || value === "true";

export const SETUP_BLOCKED_URL = `/_emdash/admin/login?error=not_allowed&message=${encodeURIComponent(
	"Atmosphere sign-in is closed until site setup is complete.",
)}`;

/** Whether to refuse this request (see the module comment). */
export async function blockForSetup(input: {
	path: string;
	routePattern?: string;
	contributorSignin: boolean;
	readSetupComplete: () => Promise<unknown>;
}): Promise<boolean> {
	if (!input.contributorSignin || !isAtmosphereRequest(input)) return false;
	try {
		return !isSetupComplete(await input.readSetupComplete());
	} catch {
		return true;
	}
}
