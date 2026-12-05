import { builderActors } from '$lib/markdown/render';
import type { BuilderProfile, BuilderProfiles } from '$lib/markdown/builders';
import { APPVIEW, type FetchLike, type KvLike } from './bsky-posts';
import { cleanHandle } from './verified-handle';

/**
 * Profiles for `builders` blocks (lib/markdown/builders.ts): avatar, display
 * name, appview-verified handle and bio from the public appview.
 *
 * SSRF rule (as bsky-posts.ts): the only host fetched is APPVIEW; actors are
 * grammar-checked by the parser and sent as encoded query parameters. Every
 * request has a timeout, results are KV-cached for an hour, and nothing here
 * throws — a person who doesn't resolve gets the organizer-written card.
 */

const CACHE_PREFIX = 'builder:v1:';
const CACHE_TTL = 3600;
/** A person the appview answered without (typo, deleted, invalid handle): don't ask again for 10 min. */
const MISS_TTL = 600;
const MISS = '{"miss":true}';
const BATCH = 25;
/** Upper bound on lookups per render; a post naming more shows the rest unhydrated. */
export const MAX_BUILDERS = 100;

const DESCRIPTION_MAX = 2000;

const text = (v: unknown, max: number): string | null => {
	if (typeof v !== 'string') return null;
	const s = v.replace(/\s+/g, ' ').trim().slice(0, max);
	return s || null;
};

const cdnAvatar = (u: unknown): string | null =>
	typeof u === 'string' && u.length <= 1024 && u.startsWith('https://cdn.bsky.app/') ? u : null;

/** One appview profile view → a card's data, or null without a verified handle. */
export function toBuilderProfile(raw: unknown): BuilderProfile | null {
	if (!raw || typeof raw !== 'object') return null;
	const p = raw as Record<string, unknown>;
	const handle = cleanHandle(p.handle);
	if (typeof p.did !== 'string' || !p.did.startsWith('did:') || !handle) return null;
	return {
		did: p.did,
		handle,
		displayName: text(p.displayName, 64),
		avatar: cdnAvatar(p.avatar),
		description: typeof p.description === 'string' ? p.description.slice(0, DESCRIPTION_MAX) : null
	};
}

/** The batch's profiles, or null when the appview didn't answer (nothing may be cached as a miss). */
async function fetchBatch(actors: string[], fetchFn: FetchLike, signal: AbortSignal): Promise<BuilderProfile[] | null> {
	const url = new URL('/xrpc/app.bsky.actor.getProfiles', APPVIEW);
	for (const a of actors) url.searchParams.append('actors', a);
	try {
		const res = await fetchFn(url.href, { signal });
		if (!res.ok) return null;
		const body = (await res.json()) as { profiles?: unknown };
		if (!Array.isArray(body.profiles)) return null;
		return body.profiles.map(toBuilderProfile).filter((p): p is BuilderProfile => p !== null);
	} catch (e) {
		console.error('builder profiles batch failed', e);
		return null;
	}
}

/**
 * Profiles for the given actors (DIDs or lowercased handles), keyed by the
 * actor as written. A handle only matches the profile whose verified handle
 * it is, so a stale or wrong handle falls back to the written card.
 */
export async function loadBuilderProfiles(
	actors: string[],
	deps: { fetch: FetchLike; kv?: KvLike } | undefined,
	timeoutMs = 3000
): Promise<BuilderProfiles> {
	const wanted = [...new Set(actors)].slice(0, MAX_BUILDERS);
	if (!wanted.length || !deps) return {};
	const out: BuilderProfiles = {};
	const controller = new AbortController();
	const timer = setTimeout(() => controller.abort(), timeoutMs);
	try {
		const misses: string[] = [];
		await Promise.all(
			wanted.map(async (actor) => {
				try {
					const hit = deps.kv ? await deps.kv.get(CACHE_PREFIX + actor) : null;
					if (hit === MISS) return;
					const profile = hit ? toBuilderProfile(JSON.parse(hit)) : null;
					if (profile) out[actor] = profile;
					else misses.push(actor);
				} catch {
					misses.push(actor);
				}
			})
		);
		const batches: string[][] = [];
		for (let i = 0; i < misses.length; i += BATCH) batches.push(misses.slice(i, i + BATCH));
		const results = await Promise.all(batches.map((b) => fetchBatch(b, deps.fetch, controller.signal)));
		const byKey = new Map<string, BuilderProfile>();
		const answered = new Set<string>();
		results.forEach((found, i) => {
			if (!found) return;
			for (const a of batches[i]) answered.add(a);
			for (const p of found) {
				byKey.set(p.did, p);
				byKey.set(p.handle, p);
			}
		});
		await Promise.all(
			misses.map(async (actor) => {
				const p = byKey.get(actor);
				if (p) out[actor] = p;
				// Only a batch the appview answered can say someone is missing.
				if (!p && !answered.has(actor)) return;
				try {
					await deps.kv?.put(CACHE_PREFIX + actor, p ? JSON.stringify(p) : MISS, { expirationTtl: p ? CACHE_TTL : MISS_TTL });
				} catch (e) {
					console.error('builder profile cache write failed', e);
				}
			})
		);
		return out;
	} catch (e) {
		console.error('builder profiles unavailable', e);
		return out;
	} finally {
		clearTimeout(timer);
	}
}

export type BuildersLoader = (bodies: string[]) => Promise<BuilderProfiles>;

/**
 * One loader per request: an actor already asked for (or in flight) is
 * never fetched again, so `/`'s sections and updates share lookups even
 * on a cold cache.
 */
export function requestBuildersLoader(deps: { fetch: FetchLike; kv?: KvLike } | undefined): BuildersLoader {
	const pending = new Map<string, Promise<BuilderProfiles>>();
	return async (bodies) => {
		const actors = [...new Set(bodies.flatMap((b) => builderActors(b)))];
		const fresh = actors.filter((a) => !pending.has(a));
		if (fresh.length) {
			const batch = loadBuilderProfiles(fresh, deps);
			for (const a of fresh) pending.set(a, batch);
		}
		const out: BuilderProfiles = {};
		await Promise.all(
			actors.map(async (a) => {
				const p = (await pending.get(a))?.[a];
				if (p) out[a] = p;
			})
		);
		return out;
	};
}

/** Profiles for every `builders` block across these markdown bodies. */
export function loadBuildersFor(
	bodies: string[],
	deps: { fetch: FetchLike; kv?: KvLike } | undefined
): Promise<BuilderProfiles> {
	return loadBuilderProfiles(bodies.flatMap((b) => builderActors(b)), deps);
}
