import { describe, expect, it } from "vitest";
import { entryRkey } from "./records";
import { CROSSPOST_WINDOW_MS, type SiteConfig, Syncer, toEntry } from "./sync";

const CFG: SiteConfig = {
	siteUrl: "https://buildersretre.at",
	name: "ABR",
	description: "d",
	did: "did:plc:vptcmdzosgrnra7rwslui7yh",
	pds: "https://pds.example",
	collection: "updates",
	defaultCover: "/media/cover.jpg",
};
const ID = "01M997A9BHYW1A1YY3FPF12YXA";
const entry = { id: ID, slug: "hello", title: "Hello", body: [{ _type: "block", _key: "a", style: "normal", markDefs: [], children: [{ _type: "span", _key: "s", text: "Body", marks: [] }] }], publishedAt: "2026-12-07T18:00:00.000Z" };

function kvStore() {
	const m = new Map<string, unknown>();
	return {
		map: m,
		get: async <T>(k: string) => (m.has(k) ? (m.get(k) as T) : null),
		set: async (k: string, v: unknown) => void m.set(k, structuredClone(v)),
		delete: async (k: string) => m.delete(k),
		list: async (prefix = "") => [...m].filter(([k]) => k.startsWith(prefix)).map(([key, value]) => ({ key, value })),
	};
}

/** A fake PDS + AppView + site. `verify` decides whether getEmbedExternalView passes. */
function world(opts: { verify: boolean }) {
	const calls: string[] = [];
	const records = new Map<string, unknown>();
	const json = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status, headers: { "content-type": "application/json" } });
	const http = {
		fetch: async (url: string, init?: RequestInit) => {
			const u = new URL(url);
			const method = u.pathname.replace("/xrpc/", "");
			const body = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
			if (u.host === "buildersretre.at") return new Response(new Uint8Array(10), { headers: { "content-type": "image/jpeg" } });
			if (method === "app.bsky.embed.getEmbedExternalView") {
				calls.push(`verify ${u.searchParams.get("url")}`);
				const doc = u.searchParams.get("canonicalUri")!;
				return json(opts.verify ? { associatedRefs: [{ uri: doc, cid: "doccid" }, { uri: "at://pub", cid: "pubcid" }] } : {});
			}
			if (method === "com.atproto.server.createSession") return json({ accessJwt: "a", refreshJwt: "r", did: CFG.did });
			if (method === "com.atproto.repo.getRecord") return json({ error: "RecordNotFound" }, 400);
			if (method === "com.atproto.repo.uploadBlob") return json({ blob: { $type: "blob", ref: { $link: "bafy" }, mimeType: "image/jpeg", size: 10 } });
			if (method === "com.atproto.repo.putRecord") {
				calls.push(`put ${body.collection}`);
				records.set(`${body.collection}/${body.rkey}`, body.record);
				return json({ uri: `at://${CFG.did}/${body.collection}/${body.rkey}`, cid: `cid-${body.collection}` });
			}
			if (method === "com.atproto.repo.deleteRecord") {
				calls.push(`delete ${body.collection}`);
				records.delete(`${body.collection}/${body.rkey}`);
				return json({});
			}
			throw new Error(`unexpected ${url}`);
		},
	};
	return { http, calls, records };
}

const log = { info() {}, warn() {}, error() {} };

describe("Syncer", () => {
	it("publishes the document and cross-posts once the AppView verifies it", async () => {
		const w = world({ verify: true });
		const s = new Syncer({ http: w.http, kv: kvStore(), log, appPassword: "pw" }, CFG);
		const st = await s.publish(entry, { crosspost: true });
		expect(st.postState).toBe("posted");
		expect(w.calls).toEqual([
			"put site.standard.publication",
			"put site.standard.document",
			"verify https://buildersretre.at/updates/hello",
			"put app.bsky.feed.post",
			"put site.standard.document",
		]);
		const post = w.records.get(`app.bsky.feed.post/${entryRkey(ID)}`) as { embed: { external: { associatedRefs: unknown[]; thumb?: unknown } } };
		expect(post.embed.external.associatedRefs).toHaveLength(2);
		expect(post.embed.external.thumb).toBeDefined();
		const doc = w.records.get(`site.standard.document/${entryRkey(ID)}`) as { bskyPostRef?: { uri: string }; coverImage?: unknown };
		expect(doc.bskyPostRef?.uri).toContain("app.bsky.feed.post");
		expect((doc as { path?: string }).path).toBe("/updates/hello");
		expect(doc.coverImage).toBeDefined();
	});

	it("waits (no post) until verified, then gives up after a day", async () => {
		const w = world({ verify: false });
		let now = Date.parse("2026-12-07T18:00:00Z");
		const s = new Syncer({ http: w.http, kv: kvStore(), log, appPassword: "pw", now: () => new Date(now) }, CFG);
		const st = await s.publish(entry, { crosspost: true });
		expect(st.postState).toBe("pending");
		expect(await s.pending()).toEqual([ID]);
		expect(w.calls).not.toContain("put app.bsky.feed.post");
		now += CROSSPOST_WINDOW_MS + 1;
		const later = await s.tryCrosspost(entry, st);
		expect(later.postState).toBe("failed");
		expect(await s.pending()).toEqual([]);
	});

	it("doesn't re-post on edits, and backfill never cross-posts", async () => {
		const w = world({ verify: true });
		const s = new Syncer({ http: w.http, kv: kvStore(), log, appPassword: "pw" }, CFG);
		await s.publish(entry, { crosspost: true });
		await s.publish({ ...entry, title: "Edited" }, { crosspost: true });
		expect(w.calls.filter((c) => c === "put app.bsky.feed.post")).toHaveLength(1);
		const doc = w.records.get(`site.standard.document/${entryRkey(ID)}`) as { title: string; bskyPostRef?: unknown };
		expect(doc.title).toBe("Edited");
		expect(doc.bskyPostRef).toBeDefined();

		const w2 = world({ verify: true });
		const s2 = new Syncer({ http: w2.http, kv: kvStore(), log, appPassword: "pw" }, CFG);
		expect((await s2.publish(entry, { crosspost: false })).postState).toBe("skipped");
		expect(w2.calls).not.toContain("put app.bsky.feed.post");
	});

	it("skips the cross-post for an update that is a Bluesky post", async () => {
		const w = world({ verify: true });
		const s = new Syncer({ http: w.http, kv: kvStore(), log, appPassword: "pw" }, CFG);
		const body = [{ _type: "block", _key: "a", style: "normal", markDefs: [], children: [{ _type: "span", _key: "s", text: "https://bsky.app/profile/a.example/post/3kabc", marks: [] }] }];
		const st = await s.publish({ ...entry, body }, { crosspost: true });
		expect(st).toMatchObject({ postState: "skipped", reason: "bluesky-post" });
		expect(w.calls).toContain("put site.standard.document");
	});

	it("edits refresh only what it published: never creates state, keeps the post ref", async () => {
		const w = world({ verify: true });
		const s = new Syncer({ http: w.http, kv: kvStore(), log, appPassword: "pw" }, CFG);
		expect(await s.refresh(entry)).toBeNull();
		expect(w.calls).toEqual([]);
		await s.publish(entry, { crosspost: true });
		await s.refresh({ ...entry, title: "Edited" });
		const doc = w.records.get(`site.standard.document/${entryRkey(ID)}`) as { title: string; bskyPostRef?: unknown };
		expect(doc).toMatchObject({ title: "Edited" });
		expect(doc.bskyPostRef).toBeDefined();
		expect(w.calls.filter((c) => c === "put app.bsky.feed.post")).toHaveLength(1);
	});

	it("doesn't post an update withdrawn while the AppView was verifying it", async () => {
		const w = world({ verify: false });
		const kv = kvStore();
		const s = new Syncer({ http: w.http, kv, log, appPassword: "pw" }, CFG);
		const st = await s.publish(entry, { crosspost: true });
		// Verification passes, but the entry is withdrawn during that request.
		const http = {
			fetch: async (url: string, init?: RequestInit) => {
				if (url.includes("getEmbedExternalView")) {
					await kv.delete(`entry:${ID}`);
					return new Response(JSON.stringify({ associatedRefs: [{ uri: `at://${CFG.did}/site.standard.document/${entryRkey(ID)}`, cid: "c" }] }));
				}
				return w.http.fetch(url, init);
			},
		};
		const s2 = new Syncer({ http, kv, log, appPassword: "pw" }, CFG);
		await s2.tryCrosspost(entry, st);
		expect(w.calls).not.toContain("put app.bsky.feed.post");
		expect(await s2.state(ID)).toBeNull();
	});

	it("credits the writer in contributors, and publishes anyway when the lookup fails", async () => {
		const w = world({ verify: false });
		const writerDid = async (entryId: string) => (entryId === ID ? "did:plc:aaaaaaaaaaaaaaaaaaaaaaaa" : null);
		const s = new Syncer({ http: w.http, kv: kvStore(), log, appPassword: "pw", writerDid }, CFG);
		await s.publish(entry, { crosspost: false });
		const doc = () => w.records.get(`site.standard.document/${entryRkey(ID)}`) as { contributors?: unknown };
		expect(doc().contributors).toEqual([{ did: "did:plc:aaaaaaaaaaaaaaaaaaaaaaaa", role: "author" }]);

		const broken = new Syncer({ http: w.http, kv: kvStore(), log, appPassword: "pw", writerDid: async () => { throw new Error("no table"); } }, CFG);
		await broken.publish(entry, { crosspost: false });
		expect(doc()).not.toHaveProperty("contributors");
	});

	it("keeps a first publish that failed mid-way pending, so the retry finishes it", async () => {
		const w = world({ verify: true });
		let failNext = true;
		const http = {
			fetch: async (url: string, init?: RequestInit) => {
				if (failNext && url.includes("putRecord")) {
					failNext = false;
					return new Response(JSON.stringify({ error: "InternalServerError" }), { status: 502 });
				}
				return w.http.fetch(url, init);
			},
		};
		const s = new Syncer({ http, kv: kvStore(), log, appPassword: "pw" }, CFG);
		await expect(s.publish(entry, { crosspost: true })).rejects.toThrow();
		expect(await s.pending()).toEqual([ID]);
		expect((await s.publish(entry, { crosspost: false })).postState).toBe("pending"); // backfill doesn't post it
		expect(w.calls).not.toContain("put app.bsky.feed.post");
		expect((await s.retry(entry))?.postState).toBe("posted");
		expect(w.records.has(`site.standard.document/${entryRkey(ID)}`)).toBe(true);
	});

	it("an edit racing an unpublish takes its document back", async () => {
		const w = world({ verify: false });
		const kv = kvStore();
		const s = new Syncer({ http: w.http, kv, log, appPassword: "pw" }, CFG);
		await s.publish(entry, { crosspost: true });
		// The unpublish lands while the edit is writing its document.
		const http = {
			fetch: async (url: string, init?: RequestInit) => {
				const res = await w.http.fetch(url, init);
				if (url.includes("putRecord")) await kv.delete(`entry:${ID}`);
				return res;
			},
		};
		const racing = new Syncer({ http, kv, log, appPassword: "pw" }, CFG);
		expect(await racing.refresh({ ...entry, title: "Edited" })).toBeNull();
		expect(w.records.has(`site.standard.document/${entryRkey(ID)}`)).toBe(false);
	});

	it("a retry after the entry was withdrawn writes nothing", async () => {
		const w = world({ verify: false });
		const s = new Syncer({ http: w.http, kv: kvStore(), log, appPassword: "pw" }, CFG);
		await s.publish(entry, { crosspost: true });
		await s.withdraw(ID);
		const before = w.calls.length;
		expect(await s.retry(entry)).toBeNull();
		expect(w.calls.length).toBe(before);
		expect(await s.state(ID)).toBeNull();
	});

	it("caches only the access token, never the refresh token", async () => {
		const w = world({ verify: false });
		const kv = kvStore();
		const s = new Syncer({ http: w.http, kv, log, appPassword: "pw" }, CFG);
		await s.publish(entry, { crosspost: true });
		expect(kv.map.get("state:session")).toEqual({ accessJwt: "a", did: CFG.did });
	});

	it("withdraws the document and the cross-post", async () => {
		const w = world({ verify: true });
		const s = new Syncer({ http: w.http, kv: kvStore(), log, appPassword: "pw" }, CFG);
		await s.publish(entry, { crosspost: true });
		await s.withdraw(ID);
		expect(w.calls.slice(-2)).toEqual(["delete site.standard.document", "delete app.bsky.feed.post"]);
		expect(await s.state(ID)).toBeNull();
	});

	it("reads hook content: the ULID keys the records, the slug addresses the page", () => {
		expect(toEntry({ id: ID, slug: "hello", data: { title: "T", body: [] } })).toMatchObject({ id: ID, slug: "hello", title: "T" });
		expect(toEntry({ id: ID, slug: null, title: "T" })?.slug).toBe(ID);
		expect(toEntry({ slug: "x", title: "T" })).toBeNull();
	});
});
