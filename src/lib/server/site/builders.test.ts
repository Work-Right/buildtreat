import { describe, expect, it } from 'vitest';
import { loadBuilderProfiles, loadBuildersFor, requestBuildersLoader, toBuilderProfile } from './builders';
import type { FetchLike, KvLike } from './bsky-posts';

const DID = 'did:plc:abcdefghijklmnopqrstuvwx';
const view = (over: Record<string, unknown> = {}) => ({
	did: DID,
	handle: 'Alice.Example',
	displayName: '  Alice  ',
	avatar: 'https://cdn.bsky.app/img/avatar/plain/a@jpeg',
	description: 'Bio',
	...over
});

function fakeFetch(profiles: unknown[], calls: string[] = []): FetchLike {
	return async (url) => {
		calls.push(url);
		return new Response(JSON.stringify({ profiles }), { status: 200 });
	};
}

function memKv(): KvLike & { data: Map<string, string> } {
	const data = new Map<string, string>();
	return { data, get: async (k) => data.get(k) ?? null, put: async (k, v) => void data.set(k, v) };
}

describe('toBuilderProfile', () => {
	it('keeps only verified handles and CDN avatars', () => {
		expect(toBuilderProfile(view())).toEqual({
			did: DID,
			handle: 'alice.example',
			displayName: 'Alice',
			avatar: 'https://cdn.bsky.app/img/avatar/plain/a@jpeg',
			description: 'Bio'
		});
		expect(toBuilderProfile(view({ handle: 'handle.invalid' }))).toBeNull();
		expect(toBuilderProfile(view({ avatar: 'https://evil.example/a' }))?.avatar).toBeNull();
		expect(toBuilderProfile('junk')).toBeNull();
	});
});

describe('loadBuilderProfiles', () => {
	it('fetches only the fixed appview host, keyed by handle and DID as written', async () => {
		const calls: string[] = [];
		const out = await loadBuilderProfiles(['alice.example', DID], { fetch: fakeFetch([view()], calls) });
		expect(calls).toHaveLength(1);
		expect(calls[0].startsWith('https://public.api.bsky.app/xrpc/app.bsky.actor.getProfiles?')).toBe(true);
		expect(out['alice.example']?.did).toBe(DID);
		expect(out[DID]?.handle).toBe('alice.example');
	});

	it('a stale handle does not match another profile', async () => {
		const out = await loadBuilderProfiles(['old.example'], { fetch: fakeFetch([view()]) });
		expect(out).toEqual({});
	});

	it('caches hits and serves them without fetching', async () => {
		const kv = memKv();
		await loadBuilderProfiles(['alice.example'], { fetch: fakeFetch([view()]), kv });
		const calls: string[] = [];
		const out = await loadBuilderProfiles(['alice.example'], { fetch: fakeFetch([], calls), kv });
		expect(calls).toHaveLength(0);
		expect(out['alice.example']?.displayName).toBe('Alice');
	});

	it('caches a miss only when the appview answered', async () => {
		const kv = memKv();
		await loadBuilderProfiles(['typo.example'], { fetch: fakeFetch([]), kv });
		expect(kv.data.get('builder:v1:typo.example')).toBe('{"miss":true}');
		const calls: string[] = [];
		expect(await loadBuilderProfiles(['typo.example'], { fetch: fakeFetch([view()], calls), kv })).toEqual({});
		expect(calls).toHaveLength(0);

		const down = memKv();
		const failing: FetchLike = async () => new Response('nope', { status: 503 });
		await loadBuilderProfiles(['alice.example'], { fetch: failing, kv: down });
		expect(down.data.size).toBe(0);
	});

	it('never throws: failures give written cards', async () => {
		const failing: FetchLike = async () => {
			throw new Error('down');
		};
		expect(await loadBuilderProfiles(['alice.example'], { fetch: failing })).toEqual({});
		expect(await loadBuilderProfiles(['alice.example'], undefined)).toEqual({});
		const bad: FetchLike = async () => new Response('nope', { status: 500 });
		expect(await loadBuilderProfiles(['alice.example'], { fetch: bad })).toEqual({});
	});

	it('finds actors in markdown bodies', async () => {
		const out = await loadBuildersFor(['```builders\n@alice.example — hi\n```', 'no blocks'], { fetch: fakeFetch([view()]) });
		expect(Object.keys(out)).toEqual(['alice.example']);
	});

	it('a request loader fetches each actor once across calls', async () => {
		const calls: string[] = [];
		const load = requestBuildersLoader({ fetch: fakeFetch([view()], calls) });
		const block = '```builders\n@alice.example\n```';
		const [a, b] = await Promise.all([load([block]), load([block, 'text'])]);
		expect(calls).toHaveLength(1);
		expect(a['alice.example']?.did).toBe(DID);
		expect(b['alice.example']?.did).toBe(DID);
	});
});
