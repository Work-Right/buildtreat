import { describe, expect, it } from "vitest";
import type { FetchLike } from "$lib/server/site/bsky-posts";
import { type CacheLike, edgeCacheKv, loadProfilesFor } from "./builder-profiles";

const DID = "did:plc:abcdefghijklmnopqrstuvwx";
const view = { did: DID, handle: "alice.example", displayName: "Alice", avatar: null, description: "Bio" };

function memCache(): CacheLike & { data: Map<string, Response> } {
	const data = new Map<string, Response>();
	return {
		data,
		match: async (k) => data.get(k)?.clone(),
		put: async (k, r) => void data.set(k, r),
	};
}

function fakeFetch(calls: string[]): FetchLike {
	return async (url) => {
		calls.push(url);
		return new Response(JSON.stringify({ profiles: [view] }), { status: 200 });
	};
}

describe("edgeCacheKv", () => {
	it("stores values under synthetic URLs with max-age from the TTL", async () => {
		const cache = memCache();
		const kv = edgeCacheKv(cache)!;
		await kv.put("builder:v1:alice.example", "{}", { expirationTtl: 3600 });
		const [[key, res]] = [...cache.data];
		expect(key).toBe("https://builder-profiles.cache.invalid/builder%3Av1%3Aalice.example");
		expect(res.headers.get("cache-control")).toBe("max-age=3600");
		expect(await kv.get("builder:v1:alice.example")).toBe("{}");
		expect(await kv.get("missing")).toBeNull();
	});

	it("treats a failing cache as a miss, and no cache as no KV", async () => {
		const kv = edgeCacheKv({ match: () => Promise.reject(new Error("x")), put: async () => {} })!;
		expect(await kv.get("k")).toBeNull();
		expect(edgeCacheKv(undefined)).toBeUndefined();
	});
});

describe("loadProfilesFor", () => {
	it("skips the appview when no body names anyone", async () => {
		const calls: string[] = [];
		expect(await loadProfilesFor(["plain text", null], { fetch: fakeFetch(calls) })).toEqual({});
		expect(calls).toEqual([]);
	});

	it("loads once for every body, then serves from the cache", async () => {
		const cache = memCache();
		const calls: string[] = [];
		const bodies = [[{ _type: "builders", _key: "b", people: "@alice.example" }], "```builders\n@alice.example\n```"];
		const first = await loadProfilesFor(bodies, { fetch: fakeFetch(calls), cache });
		expect(first["alice.example"]?.did).toBe(DID);
		await loadProfilesFor(bodies, { fetch: fakeFetch(calls), cache });
		expect(calls).toHaveLength(1);
	});
});
