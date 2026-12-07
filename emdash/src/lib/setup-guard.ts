/**
 * Contributors must never take EmDash's first-admin path. The atproto login
 * makes the first allowed sign-in the Admin while `emdash:setup_complete` is
 * unset, and the DID isn't known until the callback has run. So when this
 * build admits contributors, every Atmosphere sign-in route is refused until
 * setup is complete. To set up a fresh database, deploy with
 * `CONTRIBUTOR_DIDS=` (organizers only), then add contributors.
 * Fails closed: setup state that can't be read counts as incomplete.
 */
export const ATMOSPHERE_PATHS = [
	"/_emdash/api/auth/atproto/login",
	"/_emdash/api/auth/atproto/callback",
	"/_emdash/api/setup/atproto-admin",
];

export const isAtmospherePath = (path: string): boolean =>
	ATMOSPHERE_PATHS.some((p) => path === p || path === `${p}/`);

export const isSetupComplete = (value: unknown): boolean => value === true || value === "true";

export const SETUP_BLOCKED_URL = `/_emdash/admin/login?error=not_allowed&message=${encodeURIComponent(
	"Atmosphere sign-in is closed until site setup is complete.",
)}`;

/** Whether to refuse this request (see the module comment). */
export async function blockForSetup(input: {
	path: string;
	contributorSignin: boolean;
	readSetupComplete: () => Promise<unknown>;
}): Promise<boolean> {
	if (!input.contributorSignin || !isAtmospherePath(input.path)) return false;
	try {
		return !isSetupComplete(await input.readSetupComplete());
	} catch {
		return true;
	}
}
