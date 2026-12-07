/**
 * The few atproto calls the sync makes, over the plugin's allowlisted HTTP.
 *
 * Signs in with an app password and keeps the session (access + refresh JWT)
 * in plugin KV, so the minute-by-minute retry doesn't create a session per
 * run (PDSes rate-limit createSession). An expired access token is refreshed;
 * a dead refresh token falls back to a fresh sign-in.
 */
import type { Blob, StrongRef } from "./records";

export interface Fetcher {
	fetch(url: string, init?: RequestInit): Promise<Response>;
}

export interface SessionStore {
	get<T>(key: string): Promise<T | null>;
	set(key: string, value: unknown): Promise<void>;
	delete(key: string): Promise<boolean>;
}

export interface Account {
	/** PDS origin, e.g. `https://blacksky.app`. */
	pds: string;
	did: string;
	appPassword: string;
}

interface Session {
	accessJwt: string;
	refreshJwt: string;
	did: string;
}

const SESSION_KEY = "state:session";
/** Bluesky's AppView, for `getEmbedExternalView` (public, no auth). */
export const APPVIEW = "https://public.api.bsky.app";

export class AtprotoError extends Error {
	constructor(
		readonly method: string,
		readonly status: number,
		readonly code: string | undefined,
		message: string,
	) {
		super(`${method} failed (${status}${code ? ` ${code}` : ""}): ${message}`);
	}
}

async function fail(method: string, res: Response): Promise<never> {
	let code: string | undefined;
	let message = "";
	try {
		const body = (await res.json()) as { error?: string; message?: string };
		code = body.error;
		message = body.message ?? "";
	} catch {
		message = res.statusText;
	}
	throw new AtprotoError(method, res.status, code, message);
}

const isExpired = (e: unknown) =>
	e instanceof AtprotoError && (e.status === 401 || (e.status === 400 && (e.code === "ExpiredToken" || e.code === "InvalidToken")));

export class PdsClient {
	constructor(
		private readonly http: Fetcher,
		private readonly kv: SessionStore,
		private readonly account: Account,
	) {}

	private async xrpc<T>(method: string, init: { token?: string; body?: unknown; raw?: { bytes: ArrayBuffer; type: string } }): Promise<T> {
		const headers: Record<string, string> = {};
		if (init.token) headers.authorization = `Bearer ${init.token}`;
		let body: BodyInit | undefined;
		if (init.raw) {
			headers["content-type"] = init.raw.type;
			body = init.raw.bytes;
		} else if (init.body !== undefined) {
			headers["content-type"] = "application/json";
			body = JSON.stringify(init.body);
		}
		const res = await this.http.fetch(`${this.account.pds}/xrpc/${method}`, { method: "POST", headers, body });
		if (!res.ok) return fail(method, res);
		const text = await res.text();
		return (text ? JSON.parse(text) : {}) as T;
	}

	private async signIn(): Promise<Session> {
		const s = await this.xrpc<Session>("com.atproto.server.createSession", {
			body: { identifier: this.account.did, password: this.account.appPassword },
		});
		if (s.did !== this.account.did) throw new Error(`app password belongs to ${s.did}, not ${this.account.did}`);
		await this.kv.set(SESSION_KEY, s);
		return s;
	}

	private async session(): Promise<Session> {
		const saved = await this.kv.get<Session>(SESSION_KEY);
		return saved && saved.did === this.account.did ? saved : this.signIn();
	}

	private async refreshed(old: Session): Promise<Session> {
		try {
			const s = await this.xrpc<Session>("com.atproto.server.refreshSession", { token: old.refreshJwt });
			await this.kv.set(SESSION_KEY, s);
			return s;
		} catch {
			await this.kv.delete(SESSION_KEY);
			return this.signIn();
		}
	}

	/** An authed call, retried once with a refreshed session if the token expired. */
	private async authed<T>(method: string, init: { body?: unknown; raw?: { bytes: ArrayBuffer; type: string } }): Promise<T> {
		const s = await this.session();
		try {
			return await this.xrpc<T>(method, { ...init, token: s.accessJwt });
		} catch (e) {
			if (!isExpired(e)) throw e;
			const fresh = await this.refreshed(s);
			return this.xrpc<T>(method, { ...init, token: fresh.accessJwt });
		}
	}

	putRecord(collection: string, rkey: string, record: unknown): Promise<StrongRef> {
		return this.authed("com.atproto.repo.putRecord", { body: { repo: this.account.did, collection, rkey, record, validate: false } });
	}

	async deleteRecord(collection: string, rkey: string): Promise<void> {
		await this.authed("com.atproto.repo.deleteRecord", { body: { repo: this.account.did, collection, rkey } });
	}

	async uploadBlob(bytes: ArrayBuffer, type: string): Promise<Blob> {
		const res = await this.authed<{ blob: Blob }>("com.atproto.repo.uploadBlob", { raw: { bytes, type } });
		if (!res.blob?.ref?.$link) throw new Error("uploadBlob returned no blob");
		return res.blob;
	}

	/** A record in this repo (public read), or null when it doesn't exist. */
	async getRecord<T>(collection: string, rkey: string): Promise<{ uri: string; cid: string; value: T } | null> {
		const q = new URLSearchParams({ repo: this.account.did, collection, rkey });
		const res = await this.http.fetch(`${this.account.pds}/xrpc/com.atproto.repo.getRecord?${q}`);
		if (res.status === 400 || res.status === 404) {
			const body = (await res.json().catch(() => ({}))) as { error?: string };
			if (body.error === "RecordNotFound" || res.status === 404) return null;
			return fail("com.atproto.repo.getRecord", new Response(JSON.stringify(body), { status: res.status }));
		}
		if (!res.ok) return fail("com.atproto.repo.getRecord", res);
		return (await res.json()) as { uri: string; cid: string; value: T };
	}
}

/**
 * The AppView's verdict on a page and its document: the refs a post may
 * carry, or null while it can't verify them yet (not indexed, or the URL
 * doesn't match `publication.url + path`). Unverified refs are never used.
 */
export async function verifiedRefs(http: Fetcher, url: string, documentAtUri: string): Promise<StrongRef[] | null> {
	const q = new URLSearchParams({ url, canonicalUri: documentAtUri });
	const res = await http.fetch(`${APPVIEW}/xrpc/app.bsky.embed.getEmbedExternalView?${q}`);
	if (!res.ok) return null;
	const body = (await res.json()) as { associatedRefs?: StrongRef[] };
	const refs = (body.associatedRefs ?? []).filter((r) => typeof r?.uri === "string" && typeof r?.cid === "string");
	return refs.some((r) => r.uri === documentAtUri) ? refs.map((r) => ({ uri: r.uri, cid: r.cid })) : null;
}
