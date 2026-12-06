/**
 * Appview profiles for builder cards, loaded once per page.
 *
 * The live site cached profiles in KV; this worker has no KV for that, so the
 * cache is the Workers Cache API (per data center, best effort). Keys are
 * synthetic URLs on a host nobody serves; values are the loader's JSON.
 * A cache failure is a miss, never an error: the loader then asks the appview
 * (fixed host, 3 s timeout) and, failing that, cards render as written.
 */
import { appviewFetch, type FetchLike, type KvLike } from "$lib/server/site/bsky-posts";
import { loadBuilderProfiles } from "$lib/server/site/builders";
import type { BuilderProfiles } from "$lib/markdown/builders";
import { actorsIn, type Body } from "./body";

const CACHE_HOST = "https://builder-profiles.cache.invalid/";

/** The two cache calls this module makes (a subset of the Workers `Cache`). */
export interface CacheLike {
	match(key: string): Promise<Response | undefined>;
	put(key: string, response: Response): Promise<void>;
}

/** A `KvLike` over the Cache API; TTL becomes `cache-control: max-age`. */
export function edgeCacheKv(cache: CacheLike | undefined): KvLike | undefined {
	if (!cache) return undefined;
	const url = (key: string) => CACHE_HOST + encodeURIComponent(key);
	return {
		async get(key) {
			try {
				const hit = await cache.match(url(key));
				return hit ? await hit.text() : null;
			} catch {
				return null;
			}
		},
		async put(key, value, options) {
			const ttl = Math.max(60, Math.floor(options?.expirationTtl ?? 3600));
			await cache.put(url(key), new Response(value, { headers: { "content-type": "application/json", "cache-control": `max-age=${ttl}` } }));
		},
	};
}

/** The Workers default cache, when there is one (absent in Node tests and some dev setups). */
function defaultCache(): CacheLike | undefined {
	const caches = (globalThis as { caches?: { default?: CacheLike } }).caches;
	return caches?.default;
}

/** Profiles for every person named in these bodies' builder cards. */
export function loadProfilesFor(
	bodies: Body[],
	deps: { fetch?: FetchLike; cache?: CacheLike } = {},
): Promise<BuilderProfiles> {
	const actors = actorsIn(bodies);
	if (!actors.length) return Promise.resolve({});
	return loadBuilderProfiles(actors, { fetch: deps.fetch ?? appviewFetch, kv: edgeCacheKv(deps.cache ?? defaultCache()) });
}
