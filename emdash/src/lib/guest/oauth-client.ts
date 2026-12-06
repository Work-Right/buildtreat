/**
 * The real OAuth client for guest sign-in. Mirrors EmDash's own Atmosphere
 * Login client (@emdash-cms/auth-atproto, oauth-client.ts): a public client
 * with PKCE + DPoP, built per request (no module state on Workers), with a
 * loopback client on localhost per RFC 8252. Differences:
 * - `scope: "atproto"` (identity only);
 * - its own client id and callback (`/oauth/…`);
 * - OAuth state in the visitor's Astro session;
 * - tokens are never kept: the session store is in-memory for the one request.
 */
import {
	CompositeDidDocumentResolver,
	CompositeHandleResolver,
	DohJsonHandleResolver,
	LocalActorResolver,
	PlcDidDocumentResolver,
	WebDidDocumentResolver,
	WellKnownHandleResolver,
} from "@atcute/identity-resolver";
import { MemoryStore, OAuthClient, type StoredSession, type StoredState } from "@atcute/oauth-node-client";

import { clientMetadata, type GuestClient, type SessionLike, sessionStateStore } from "./guest";

type Did = `did:${string}:${string}`;

function isLoopback(origin: string): boolean {
	const host = new URL(origin).hostname;
	return host === "localhost" || host === "127.0.0.1";
}

export function guestOAuthClient(origin: string, session: SessionLike): GuestClient {
	const loopback = isLoopback(origin);
	const base = loopback ? origin.replace("://localhost", "://127.0.0.1") : origin;
	const actorResolver = new LocalActorResolver({
		handleResolver: new CompositeHandleResolver({
			methods: {
				dns: new DohJsonHandleResolver({ dohUrl: "https://cloudflare-dns.com/dns-query" }),
				http: new WellKnownHandleResolver(),
			},
		}),
		didDocumentResolver: new CompositeDidDocumentResolver({
			methods: { plc: new PlcDidDocumentResolver(), web: new WebDidDocumentResolver() },
		}),
	});
	const stores = {
		sessions: new MemoryStore<Did, StoredSession>(),
		states: sessionStateStore<StoredState>(session),
	};
	const meta = clientMetadata(base);
	const client = loopback
		? new OAuthClient({ metadata: { redirect_uris: [`${base}/oauth/callback`], scope: meta.scope }, stores, actorResolver })
		: new OAuthClient({
				metadata: { client_id: meta.client_id, redirect_uris: [...meta.redirect_uris], scope: meta.scope },
				stores,
				actorResolver,
			});
	return client as unknown as GuestClient;
}
