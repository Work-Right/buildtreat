import { describe, expect, it } from 'vitest';

import type { ExportSection } from './export.ts';
import { applyPublicContent, emdashApi, planPublicContent, type PlannedEntry } from './public-content.ts';

const row = (over: Partial<ExportSection>): ExportSection => ({
	id: 1,
	title: 'T',
	body: 'B',
	visibility: 'public',
	position: 1,
	updated_at: '2026-11-01T00:00:00Z',
	updated_by: 'did:plc:aaaaaaaaaaaaaaaaaaaaaaaa',
	kind: 'section',
	published_at: null,
	...over
});

describe('planPublicContent', () => {
	it('keeps only public rows, in page order, sections and updates to their collections', () => {
		const plan = planPublicContent([
			row({ id: 3, title: 'Second', position: 2 }),
			row({ id: 4, title: 'Hidden', visibility: 'hidden' }),
			row({ id: 5, title: 'Invited', visibility: 'invited' }),
			row({ id: 1, title: 'First', position: 1 }),
			row({ id: 7, title: 'News', kind: 'update', position: 9, published_at: '2026-11-15' })
		]);
		expect(plan).toEqual([
			{ collection: 'retreat_sections', sourceId: 1, data: { title: 'First', body: 'B', order: 1 } },
			{ collection: 'retreat_sections', sourceId: 3, data: { title: 'Second', body: 'B', order: 2 } },
			{ collection: 'updates', sourceId: 7, data: { title: 'News', body: 'B' }, publishedAt: '2026-11-15T12:00:00.000Z' }
		]);
	});
});

describe('applyPublicContent', () => {
	it('creates and publishes new entries, skips published titles, and publishes a leftover draft', async () => {
		const calls: string[] = [];
		const api = {
			existing: async (c: string) =>
				new Map(
					c === 'retreat_sections'
						? [
								['First', { id: 'f', status: 'published' }],
								['Draft', { id: 'd', status: 'draft' }]
							]
						: []
				),
			create: async (e: PlannedEntry) => (calls.push(`create ${e.data.title}`), `id-${e.data.title}`),
			publish: async (_c: string, id: string) => void calls.push(`publish ${id}`)
		};
		const plan = planPublicContent([
			row({ id: 1, title: 'First' }),
			row({ id: 2, title: 'Second', position: 2 }),
			row({ id: 3, title: 'Draft', position: 3 })
		]);
		const res = await applyPublicContent(plan, api, () => {});
		expect(res).toEqual({ created: 1, published: 1, skipped: 1 });
		expect(calls).toEqual(['create Second', 'publish id-Second', 'publish d']);
	});
});

describe('applyPublicContent duplicates', () => {
	it('refuses a plan with two entries of the same title in one collection, before writing anything', async () => {
		const calls: string[] = [];
		const api = {
			existing: async () => new Map(),
			create: async (e: PlannedEntry) => (calls.push(`create ${e.data.title}`), 'x'),
			publish: async () => void calls.push('publish')
		};
		const plan = planPublicContent([row({ id: 1, title: 'Same' }), row({ id: 2, title: 'Same', position: 2 })]);
		await expect(applyPublicContent(plan, api, () => {})).rejects.toThrow(/live #1 and #2.*"Same"/);
		expect(calls).toEqual([]);
	});

	it('allows the same title in different collections', async () => {
		const api = { existing: async () => new Map(), create: async () => 'x', publish: async () => {} };
		const plan = planPublicContent([row({ id: 1, title: 'Same' }), row({ id: 2, title: 'Same', kind: 'update', published_at: '2026-11-15' })]);
		expect(await applyPublicContent(plan, api, () => {})).toEqual({ created: 2, published: 0, skipped: 0 });
	});
});

describe('emdashApi', () => {
	it('sends the token and CSRF header, and reads the created id', async () => {
		const seen: Array<{ url: string; method: string; auth: string | null; csrf: string | null; body: unknown }> = [];
		const fake = (async (url: URL, init: RequestInit) => {
			const h = new Headers(init.headers);
			seen.push({ url: String(url), method: init.method ?? 'GET', auth: h.get('authorization'), csrf: h.get('x-emdash-request'), body: init.body ? JSON.parse(String(init.body)) : null });
			const body = String(url).endsWith('/publish') ? {} : { data: { item: { id: 'ulid-1' } } };
			return new Response(JSON.stringify(body), { status: 201 });
		}) as unknown as typeof fetch;
		const api = emdashApi('https://site.test', 'tok', fake);
		const entry: PlannedEntry = { collection: 'updates', sourceId: 7, data: { title: 'N', body: 'B' }, publishedAt: '2026-11-15T12:00:00.000Z' };
		expect(await api.create(entry)).toBe('ulid-1');
		await api.publish('updates', 'ulid-1');
		expect(seen[0]).toEqual({
			url: 'https://site.test/_emdash/api/content/updates',
			method: 'POST',
			auth: 'Bearer tok',
			csrf: '1',
			body: { data: { title: 'N', body: 'B' }, publishedAt: '2026-11-15T12:00:00.000Z' }
		});
		expect(seen[1]!.url).toBe('https://site.test/_emdash/api/content/updates/ulid-1/publish');
	});

	it('lists existing entries with their id and status across pages', async () => {
		const pages = [
			{ data: { items: [{ id: 'a', status: 'published', data: { title: 'A' } }], nextCursor: 'c2' } },
			{ data: { items: [{ id: 'b', status: 'draft', data: { title: 'B' } }], nextCursor: null } }
		];
		const fake = (async () => new Response(JSON.stringify(pages.shift()), { status: 200 })) as unknown as typeof fetch;
		const got = await emdashApi('https://site.test', 't', fake).existing('updates');
		expect([...got]).toEqual([
			['A', { id: 'a', status: 'published' }],
			['B', { id: 'b', status: 'draft' }]
		]);
	});

	it('surfaces API errors with the status', async () => {
		const fake = (async () => new Response('{"error":"nope"}', { status: 403 })) as unknown as typeof fetch;
		await expect(emdashApi('https://site.test', 't', fake).publish('updates', 'x')).rejects.toThrow(/403/);
	});
});
