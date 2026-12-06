import { describe, expect, it } from "vitest";

import {
	GUEST_KEY,
	type GuestClient,
	type SessionLike,
	clientMetadata,
	getGuest,
	isSameOrigin,
	sessionStateStore,
	signIn,
	signOut,
	finishSignIn,
} from "./guest";

const ORIGIN = "https://site.test";
const DID = "did:plc:ewvi7nxzyoun6zhxrhs64oiz";

function memorySession(): SessionLike & { data: Map<string, unknown>; regenerated: number } {
	const data = new Map<string, unknown>();
	return {
		data,
		regenerated: 0,
		async get(key) {
			return data.get(key);
		},
		set(key, value) {
			data.set(key, value);
		},
		delete(key) {
			data.delete(key);
		},
		async regenerate() {
			this.regenerated++;
		},
	};
}

function fakeClient(over: Partial<GuestClient> = {}): GuestClient & { authorized: unknown[] } {
	const authorized: unknown[] = [];
	return {
		authorized,
		async authorize(options) {
			authorized.push(options);
			return { url: new URL("https://pds.test/authorize?x=1") };
		},
		async callback() {
			return { session: { did: DID }, state: { returnTo: "/register" } };
		},
		...over,
	};
}

describe("clientMetadata", () => {
	it("is a public, identity-only client on its own client id and callback", () => {
		expect(clientMetadata(ORIGIN)).toMatchObject({
			client_id: `${ORIGIN}/oauth/client-metadata.json`,
			redirect_uris: [`${ORIGIN}/oauth/callback`],
			scope: "atproto",
			token_endpoint_auth_method: "none",
			dpop_bound_access_tokens: true,
			grant_types: ["authorization_code", "refresh_token"],
			response_types: ["code"],
			application_type: "web",
		});
	});
});

describe("isSameOrigin", () => {
	it("requires the Origin header to match the site", () => {
		expect(isSameOrigin(new Request(`${ORIGIN}/x`, { method: "POST", headers: { origin: ORIGIN } }), ORIGIN)).toBe(true);
		expect(isSameOrigin(new Request(`${ORIGIN}/x`, { method: "POST", headers: { origin: "https://evil.test" } }), ORIGIN)).toBe(false);
		expect(isSameOrigin(new Request(`${ORIGIN}/x`, { method: "POST" }), ORIGIN)).toBe(false);
	});
});

describe("sessionStateStore", () => {
	it("stores OAuth states in the visitor's session and clears them all", async () => {
		const session = memorySession();
		const store = sessionStateStore(session);
		await store.set("s1", { a: 1 } as never);
		await store.set("s2", { b: 2 } as never);
		expect(await store.get("s1")).toEqual({ a: 1 });
		await store.delete("s1");
		expect(await store.get("s1")).toBeUndefined();
		await store.clear();
		expect(await store.get("s2")).toBeUndefined();
		expect([...session.data.keys()].filter((k) => k.startsWith("guestOAuth"))).toEqual(["guestOAuthStates"]);
	});
});

describe("signIn", () => {
	it("starts identity-only OAuth for a handle, carrying a safe returnTo in the OAuth state", async () => {
		const client = fakeClient();
		const res = await signIn({ handle: " @Alice.Example ", returnTo: "/register?x=1" }, client, ORIGIN);
		expect(res).toEqual({ ok: true, url: "https://pds.test/authorize?x=1" });
		expect(client.authorized[0]).toEqual({
			target: { type: "account", identifier: "alice.example" },
			state: { returnTo: "/register?x=1" },
		});
	});
	it("drops an unsafe returnTo and accepts a DID", async () => {
		const client = fakeClient();
		await signIn({ handle: DID, returnTo: "//evil.test" }, client, ORIGIN);
		expect(client.authorized[0]).toEqual({ target: { type: "account", identifier: DID }, state: { returnTo: null } });
	});
	it("rejects an empty or malformed handle without calling out", async () => {
		const client = fakeClient();
		expect(await signIn({ handle: "  " }, client, ORIGIN)).toEqual({ ok: false, status: 400, message: "Enter your handle" });
		expect((await signIn({ handle: "not a handle" }, client, ORIGIN)).ok).toBe(false);
		expect(client.authorized).toHaveLength(0);
	});
	it("reports a resolution failure as a friendly 400", async () => {
		const client = fakeClient({
			async authorize() {
				throw new Error("handle could not be resolved");
			},
		});
		expect(await signIn({ handle: "ghost.example" }, client, ORIGIN)).toEqual({
			ok: false,
			status: 400,
			message: "Couldn’t find that account — check the handle and try again",
		});
	});
});

describe("finishSignIn", () => {
	it("stores the verified DID in a fresh session and returns to the saved page", async () => {
		const session = memorySession();
		const to = await finishSignIn(new URLSearchParams("code=c&state=s"), fakeClient(), session, ORIGIN);
		expect(to).toBe("/register");
		expect(session.regenerated).toBe(1);
		expect(await getGuest(session)).toEqual({ did: DID });
	});
	it("goes home when the saved page is missing or unsafe", async () => {
		const session = memorySession();
		const client = fakeClient({
			async callback() {
				return { session: { did: DID }, state: { returnTo: "https://evil.test" } };
			},
		});
		expect(await finishSignIn(new URLSearchParams(), client, session, ORIGIN)).toBe("/");
	});
	it("signs nobody in when the callback fails, and says so on the home page", async () => {
		const session = memorySession();
		const client = fakeClient({
			async callback() {
				throw new Error("bad state");
			},
		});
		expect(await finishSignIn(new URLSearchParams(), client, session, ORIGIN)).toBe("/?signin=failed");
		expect(await getGuest(session)).toBeNull();
		expect(session.regenerated).toBe(0);
	});
	it("refuses a did:plc of the wrong length", async () => {
		const session = memorySession();
		const client = fakeClient({
			async callback() {
				return { session: { did: "did:plc:abc" }, state: null };
			},
		});
		expect(await finishSignIn(new URLSearchParams(), client, session, ORIGIN)).toBe("/?signin=failed");
	});
	it("refuses a callback whose subject isn't a well-formed DID", async () => {
		const session = memorySession();
		const client = fakeClient({
			async callback() {
				return { session: { did: "not-a-did" }, state: null };
			},
		});
		expect(await finishSignIn(new URLSearchParams(), client, session, ORIGIN)).toBe("/?signin=failed");
		expect(await getGuest(session)).toBeNull();
	});
});

describe("getGuest / signOut", () => {
	it("reads only a well-formed guest record, and signOut clears it", async () => {
		const session = memorySession();
		session.set(GUEST_KEY, { did: "garbage" });
		expect(await getGuest(session)).toBeNull();
		session.set(GUEST_KEY, { did: DID });
		expect(await getGuest(session)).toEqual({ did: DID });
		await signOut(session);
		expect(await getGuest(session)).toBeNull();
	});
	it("treats a missing session as signed out", async () => {
		expect(await getGuest(undefined)).toBeNull();
	});
});
