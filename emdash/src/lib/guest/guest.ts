/**
 * Guest sign-in: the site's own identity-only atproto OAuth.
 *
 * Atmosphere Login (EmDash's atproto sign-in) asks for broad account access
 * (`atproto transition:generic`), only admits listed accounts, lands in the
 * admin, and gives plugins no DID. Guests sign in here instead:
 * - `scope: "atproto"` only, which proves who you are and nothing else;
 * - any atproto account can sign in, and the gathering plugin decides what
 *   each DID may see;
 * - the guest's verified DID lives in the Astro session, never as an EmDash user.
 *
 * Organizers still use Atmosphere Login to reach the EmDash admin.
 *
 * Everything here takes its dependencies (OAuth client, session) as arguments,
 * so it's unit-tested without a network. `oauth-client.ts` builds the real client.
 */
import { safeReturnTo } from "../return-to";

/** The Astro session key holding the signed-in guest. */
export const GUEST_KEY = "guest";
const STATE_PREFIX = "guestOAuth:";
const STATE_INDEX = "guestOAuthStates";

export interface Guest {
	did: string;
}

/** The subset of Astro's session API used here. */
export interface SessionLike {
	get(key: string): Promise<unknown>;
	set(key: string, value: unknown): void;
	delete(key: string): void;
	regenerate(): Promise<void> | void;
}

/** The subset of `@atcute/oauth-node-client`'s OAuthClient used here. */
export interface GuestClient {
	authorize(options: {
		target: { type: "account"; identifier: string };
		state?: unknown;
	}): Promise<{ url: URL }>;
	callback(params: URLSearchParams): Promise<{ session: { did: string }; state: unknown }>;
}

const DID_RE = /^did:(plc:[a-z2-7]{24}|web:[a-z0-9.%-]+(?::[a-z0-9._%-]+)*)$/i;
const HANDLE_RE = /^[a-z0-9][a-z0-9-]*(\.[a-z0-9][a-z0-9-]*)+$/i;

export const isDid = (value: string) => DID_RE.test(value);

/** Public client metadata, served at /oauth/client-metadata.json (its own client id). */
export function clientMetadata(origin: string) {
	return {
		client_id: `${origin}/oauth/client-metadata.json`,
		client_name: "Atmospheric Builders’ Retreat",
		client_uri: origin,
		redirect_uris: [`${origin}/oauth/callback`],
		scope: "atproto",
		grant_types: ["authorization_code", "refresh_token"],
		response_types: ["code"],
		token_endpoint_auth_method: "none",
		application_type: "web",
		dpop_bound_access_tokens: true,
	} as const;
}

/** State-changing guest endpoints only accept same-origin browser requests. */
export function isSameOrigin(request: Request, origin: string): boolean {
	return request.headers.get("origin") === origin;
}

/** OAuth `state` records, kept in the visitor's own session for the round trip. */
export function sessionStateStore<V>(session: SessionLike) {
	const index = async (): Promise<string[]> => {
		const v = await session.get(STATE_INDEX);
		return Array.isArray(v) ? v.filter((k): k is string => typeof k === "string") : [];
	};
	return {
		async get(key: string): Promise<V | undefined> {
			return ((await session.get(STATE_PREFIX + key)) as V | undefined) ?? undefined;
		},
		async set(key: string, value: V): Promise<void> {
			session.set(STATE_PREFIX + key, value);
			const keys = await index();
			if (!keys.includes(key)) session.set(STATE_INDEX, [...keys, key]);
		},
		async delete(key: string): Promise<void> {
			session.delete(STATE_PREFIX + key);
			session.set(
				STATE_INDEX,
				(await index()).filter((k) => k !== key),
			);
		},
		async clear(): Promise<void> {
			for (const key of await index()) session.delete(STATE_PREFIX + key);
			session.set(STATE_INDEX, []);
		},
	};
}

export type SignInResult = { ok: true; url: string } | { ok: false; status: 400; message: string };

/** Start sign-in for a handle or DID; the returnTo path rides in the OAuth state. */
export async function signIn(
	input: { handle?: unknown; returnTo?: unknown },
	client: GuestClient,
	origin: string,
): Promise<SignInResult> {
	const raw = typeof input.handle === "string" ? input.handle.trim().replace(/^@/, "") : "";
	if (!raw) return { ok: false, status: 400, message: "Enter your handle" };
	const identifier = isDid(raw) ? raw : raw.toLowerCase();
	if (!isDid(identifier) && !HANDLE_RE.test(identifier)) {
		return { ok: false, status: 400, message: "That doesn’t look like a handle — try something like you.bsky.social" };
	}
	const returnTo = typeof input.returnTo === "string" ? safeReturnTo(input.returnTo, origin) : null;
	try {
		const { url } = await client.authorize({ target: { type: "account", identifier }, state: { returnTo } });
		return { ok: true, url: url.toString() };
	} catch {
		return { ok: false, status: 400, message: "Couldn’t find that account — check the handle and try again" };
	}
}

/**
 * Finish sign-in at /oauth/callback. Returns where to send the browser: the
 * saved page, `/`, or `/?signin=failed`. Only a well-formed, PDS-verified DID
 * is stored, in a freshly regenerated session (no session fixation).
 */
export async function finishSignIn(
	params: URLSearchParams,
	client: GuestClient,
	session: SessionLike,
	origin: string,
): Promise<string> {
	let did: string;
	let state: unknown;
	try {
		const result = await client.callback(params);
		did = result.session.did;
		state = result.state;
	} catch {
		return "/?signin=failed";
	}
	if (!isDid(did)) return "/?signin=failed";
	await session.regenerate();
	session.set(GUEST_KEY, { did } satisfies Guest);
	const saved = (state as { returnTo?: unknown } | null)?.returnTo;
	return (typeof saved === "string" && safeReturnTo(saved, origin)) || "/";
}

export async function getGuest(session: SessionLike | undefined): Promise<Guest | null> {
	if (!session) return null;
	const v = (await session.get(GUEST_KEY)) as { did?: unknown } | undefined;
	return v && typeof v.did === "string" && isDid(v.did) ? { did: v.did } : null;
}

export async function signOut(session: SessionLike): Promise<void> {
	session.delete(GUEST_KEY);
}
