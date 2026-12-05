import { beforeEach, describe, expect, it } from 'vitest';
import type { D1Database } from '@cloudflare/workers-types';
import { sqliteD1 } from '$lib/server/test/sqlite-d1';
import { createSection, getSection } from './sections';
import { isTid } from './tid';
import {
	readLastSync,
	recordLastSync,
	resetPublishSessionCache,
	resolvePds,
	documentRecord,
	documentRkey,
	documentUri,
	excerpt,
	plainText,
	publicationRecord,
	publicationRkey,
	publicationUri,
	publisherDid,
	standardSiteConfigured,
	syncStandardSite
} from './standard-site';

const DID = 'did:plc:h3wpawnrlptr4534chevddo6';
const ORIGIN = 'https://buildersretre.at';
const ENV = { STANDARD_SITE_DID: DID, STANDARD_SITE_APP_PASSWORD: 'app-pass' };

// The publish session is cached per isolate; every test starts signed out.
beforeEach(() => resetPublishSessionCache());

describe('configuration', () => {
	it('needs a well-formed DID and the app password', () => {
		expect(standardSiteConfigured(ENV)).toBe(true);
		expect(standardSiteConfigured({ STANDARD_SITE_DID: DID })).toBe(false);
		expect(standardSiteConfigured({ STANDARD_SITE_APP_PASSWORD: 'x' })).toBe(false);
		expect(publisherDid({ STANDARD_SITE_DID: 'chaosgreml.in' })).toBeNull();
		expect(publisherDid({ STANDARD_SITE_DID: ` ${DID} ` })).toBe(DID);
	});
});

describe('record keys', () => {
	it('are valid, stable TIDs, distinct per update and from the publication', () => {
		expect(isTid(publicationRkey())).toBe(true);
		expect(isTid(documentRkey(1))).toBe(true);
		expect(documentRkey(7)).toBe(documentRkey(7));
		expect(new Set([publicationRkey(), documentRkey(1), documentRkey(2)]).size).toBe(3);
		expect(publicationUri(DID)).toBe(`at://${DID}/site.standard.publication/${publicationRkey()}`);
		expect(documentUri(DID, 3)).toBe(`at://${DID}/site.standard.document/${documentRkey(3)}`);
	});
});

describe('plainText', () => {
	it('drops markdown but keeps words, list items and paragraphs', () => {
		const md = '## Day one\n\nWe met **everyone** at [the house](https://example.com).\n\n- **When** — Friday\n- _Who_ — builders\n\n\n> quoted `code`';
		expect(plainText(md)).toBe('Day one\n\nWe met everyone at the house.\n\n• When — Friday\n• Who — builders\n\nquoted code');
	});

	it('leaves snake_case and lone asterisks alone', () => {
		expect(plainText('use site_standard and 2 * 3')).toBe('use site_standard and 2 * 3');
	});
});

describe('excerpt', () => {
	it('takes the first paragraph and cuts long ones at a word', () => {
		expect(excerpt('Short.\n\nSecond.')).toBe('Short.');
		const long = 'word '.repeat(100).trim();
		const cut = excerpt(long, 50);
		expect(cut.endsWith('…')).toBe(true);
		expect(cut.length).toBeLessThanOrEqual(51);
		expect(cut).not.toMatch(/wor…$/);
	});
});

describe('records', () => {
	it('publication: url without a trailing slash, retreat name, discoverable', () => {
		expect(publicationRecord('https://buildersretre.at/')).toMatchObject({
			$type: 'site.standard.publication',
			url: 'https://buildersretre.at',
			name: 'Atmospheric Builders’ Retreat',
			preferences: { showInDiscover: true }
		});
	});

	it('document: site, path, title, dates, plain text; no content union', () => {
		const rec = documentRecord(
			{
				id: 12,
				title: 'We’re here',
				body: 'The first of us **arrive** tonight.\n\nMore soon.',
				visibility: 'public',
				position: 0,
				updatedAt: '2026-12-04T21:00:00.000Z',
				updatedBy: DID,
				kind: 'update',
				publishedAt: '2026-12-04'
			},
			DID
		);
		expect(rec).toEqual({
			$type: 'site.standard.document',
			site: publicationUri(DID),
			path: '/updates/12',
			title: 'We’re here',
			publishedAt: '2026-12-04T20:00:00.000Z',
			updatedAt: '2026-12-04T21:00:00.000Z',
			description: 'The first of us arrive tonight.',
			textContent: 'The first of us arrive tonight.\n\nMore soon.'
		});
	});
});

/* ── sync against a fake PDS ─────────────────────────────────────────── */

interface Call {
	url: string;
	method: string;
	body: Record<string, unknown> | null;
}

function fakePds(
	opts: {
		existing?: Array<{ rkey: string; site: string }>;
		failOn?: string;
		sessionDid?: string;
		/** Runs inside each document putRecord: a concurrent edit landing mid-sync. */
		onPut?: (body: Record<string, unknown>) => Promise<void>;
		/** Tokens the fake PDS treats as expired (401 ExpiredToken on repo calls). */
		expired?: Set<string>;
		/** getRecord answers: rkey → the record's `site`, or 'ERROR' for a 502 (absent → RecordNotFound). */
		records?: Record<string, string>;
	} = {}
) {
	const calls: Call[] = [];
	let sessions = 0;
	const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
	const fetchFn = async (input: string, init?: RequestInit) => {
		const url = new URL(input);
		if (url.host === 'plc.directory') {
			calls.push({ url: input, method: 'GET', body: null });
			return json(200, { id: DID, service: [{ id: '#atproto_pds', type: 'AtprotoPersonalDataServer', serviceEndpoint: 'https://pds.example.com' }] });
		}
		const nsid = url.pathname.replace('/xrpc/', '');
		const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : null;
		calls.push({ url: input, method: init?.method ?? 'GET', body });
		if (opts.failOn === nsid) return json(400, { error: 'InvalidRequest', message: 'nope' });
		const auth = new Headers(init?.headers).get('Authorization')?.replace('Bearer ', '');
		if (auth && opts.expired?.has(auth)) return json(401, { error: 'ExpiredToken' });
		switch (nsid) {
			case 'com.atproto.server.createSession':
				sessions++;
				return json(200, { did: opts.sessionDid ?? DID, accessJwt: `jwt${sessions}` });
			case 'com.atproto.repo.putRecord':
				if (opts.onPut && body?.collection === 'site.standard.document') await opts.onPut(body);
				return json(200, {});
			case 'com.atproto.repo.deleteRecord':
				return json(200, {});
			case 'com.atproto.repo.getRecord': {
				const site = opts.records?.[url.searchParams.get('rkey') ?? ''];
				if (site === 'ERROR') return json(502, { error: 'UpstreamFailure' });
				return site ? json(200, { value: { site } }) : json(400, { error: 'RecordNotFound' });
			}
			case 'com.atproto.repo.listRecords':
				return json(200, {
					records: (opts.existing ?? []).map((r) => ({
						uri: `at://${DID}/site.standard.document/${r.rkey}`,
						value: { site: r.site }
					}))
				});
			default:
				return json(404, { error: 'MethodNotImplemented' });
		}
	};
	return { calls, fetchFn };
}

async function seeded(): Promise<{ db: D1Database; pub: number; inv: number; hidden: number }> {
	const db = sqliteD1();
	const pub = await createSection(db, { title: 'Public', body: 'hello', visibility: 'public', kind: 'update', publishedAt: '2026-12-04' }, DID);
	const inv = await createSection(db, { title: 'Invited', body: 'wifi pw', visibility: 'invited', kind: 'update', publishedAt: '2026-12-04' }, DID);
	const hidden = await createSection(db, { title: 'Draft', body: 'wip', visibility: 'hidden', kind: 'update', publishedAt: '2026-12-04' }, DID);
	return { db, pub, inv, hidden };
}

describe('syncStandardSite', () => {
	it('is inert without configuration', async () => {
		const { db } = await seeded();
		const { calls, fetchFn } = fakePds();
		expect(await syncStandardSite(db, {}, ORIGIN, fetchFn)).toEqual({ ok: false, code: 'NOT_CONFIGURED' });
		expect(calls).toHaveLength(0);
	});

	it('puts the publication and only public updates, signing in and writing at the DID document PDS', async () => {
		const { db, pub } = await seeded();
		const { calls, fetchFn } = fakePds();
		expect(await syncStandardSite(db, ENV, ORIGIN, fetchFn)).toEqual({ ok: true, published: 1, removed: 0 });
		const puts = calls.filter((c) => c.url.endsWith('putRecord'));
		expect(puts.map((c) => [c.body?.collection, c.body?.rkey])).toEqual([
			['site.standard.publication', publicationRkey()],
			['site.standard.document', documentRkey(pub)]
		]);
		expect(puts.every((c) => c.url.startsWith('https://pds.example.com/') && c.body?.repo === DID)).toBe(true);
		expect(calls[0].url).toBe(`https://plc.directory/${DID}`);
		expect(calls[1].url).toBe('https://pds.example.com/xrpc/com.atproto.server.createSession');
		expect(JSON.stringify(calls)).not.toContain('wifi pw');
	});

	it('deletes this publication’s documents that are no longer public, never anyone else’s', async () => {
		const { db, pub, inv } = await seeded();
		const ours = publicationUri(DID);
		const { calls, fetchFn } = fakePds({
			existing: [
				{ rkey: documentRkey(pub), site: ours },
				{ rkey: documentRkey(inv), site: ours },
				{ rkey: documentRkey(999), site: ours },
				{ rkey: '3lwafzkjqm25s', site: 'at://did:plc:other/site.standard.publication/x' }
			]
		});
		expect(await syncStandardSite(db, ENV, ORIGIN, fetchFn)).toEqual({ ok: true, published: 1, removed: 2 });
		const deleted = calls.filter((c) => c.url.endsWith('deleteRecord')).map((c) => c.body?.rkey);
		expect(deleted.sort()).toEqual([documentRkey(inv), documentRkey(999)].sort());
	});

	it('withdraws an update made invited while its put was in flight', async () => {
		const { db, pub } = await seeded();
		let flipped = false;
		const { calls, fetchFn } = fakePds({
			onPut: async () => {
				if (flipped) return;
				flipped = true;
				await db.prepare(`UPDATE site_sections SET visibility = 'invited' WHERE id = ?1`).bind(pub).run();
			}
		});
		expect(await syncStandardSite(db, ENV, ORIGIN, fetchFn)).toEqual({ ok: true, published: 0, removed: 1 });
		const writes = calls.filter((c) => /putRecord|deleteRecord/.test(c.url) && c.body?.collection === 'site.standard.document');
		expect(writes.map((c) => c.url.split('.').pop())).toEqual(['putRecord', 'deleteRecord']);
	});

	it('re-puts the newer version when an edit lands mid-put', async () => {
		const { db, pub } = await seeded();
		let edited = false;
		const { calls, fetchFn } = fakePds({
			onPut: async () => {
				if (edited) return;
				edited = true;
				await db.prepare(`UPDATE site_sections SET title = 'Newer', updated_at = '2026-12-05T01:00:00.000Z' WHERE id = ?1`).bind(pub).run();
			}
		});
		expect(await syncStandardSite(db, ENV, ORIGIN, fetchFn)).toMatchObject({ ok: true, published: 1 });
		const titles = calls
			.filter((c) => c.url.endsWith('putRecord') && c.body?.collection === 'site.standard.document')
			.map((c) => (c.body?.record as { title: string }).title);
		expect(titles).toEqual(['Public', 'Newer']);
	});

	it('gives up with UNSETTLED when updates change every round', async () => {
		const { db, pub } = await seeded();
		let n = 0;
		const { fetchFn } = fakePds({
			onPut: async () => {
				n++;
				await db.prepare(`UPDATE site_sections SET title = ?2 WHERE id = ?1`).bind(pub, `Edit ${n}`).run();
			}
		});
		expect(await syncStandardSite(db, ENV, ORIGIN, fetchFn)).toMatchObject({ ok: false, code: 'UNSETTLED' });
	});

	it('fails closed: after a failed put, withdraws a document whose update went invited', async () => {
		const { db, pub } = await seeded();
		const { calls, fetchFn } = fakePds({
			existing: [{ rkey: documentRkey(pub), site: publicationUri(DID) }],
			onPut: async () => {
				await db.prepare(`UPDATE site_sections SET visibility = 'invited' WHERE id = ?1`).bind(pub).run();
				throw new Error('connection reset after the write landed');
			}
		});
		expect(await syncStandardSite(db, ENV, ORIGIN, fetchFn)).toMatchObject({ ok: false, code: 'NETWORK' });
		const deletes = calls.filter((c) => c.url.endsWith('deleteRecord')).map((c) => c.body?.rkey);
		expect(deletes).toContain(documentRkey(pub));
	});

	it('fails closed after UNSETTLED too', async () => {
		const { db, pub } = await seeded();
		let n = 0;
		const { calls, fetchFn } = fakePds({
			onPut: async () => {
				n++;
				const vis = n >= 4 ? 'hidden' : 'public';
				await db.prepare(`UPDATE site_sections SET title = ?2, visibility = ?3 WHERE id = ?1`).bind(pub, `Edit ${n}`, vis).run();
			}
		});
		expect(await syncStandardSite(db, ENV, ORIGIN, fetchFn)).toMatchObject({ ok: false, code: 'UNSETTLED' });
		expect(calls.filter((c) => c.url.endsWith('deleteRecord')).map((c) => c.body?.rkey)).toContain(documentRkey(pub));
	});

	it.each(['com.atproto.repo.listRecords', 'com.atproto.repo.putRecord'])(
		'fails closed even when %s fails before the repo is listed, deleting only records that are ours',
		async (failOn) => {
			const { db, pub, inv, hidden } = await seeded();
			const ours = publicationUri(DID);
			const { calls, fetchFn } = fakePds({
				failOn,
				// inv: ours → withdrawn; hidden: another publication's → kept; 42 (just deleted): ours → withdrawn.
				records: { [documentRkey(inv)]: ours, [documentRkey(hidden)]: 'at://did:plc:other/site.standard.publication/x', [documentRkey(42)]: ours }
			});
			expect(await syncStandardSite(db, ENV, ORIGIN, fetchFn, { deletedIds: [42] })).toMatchObject({ ok: false, code: 'InvalidRequest' });
			const deletes = calls.filter((c) => c.url.endsWith('deleteRecord')).map((c) => c.body?.rkey as string);
			expect(deletes.sort()).toEqual([documentRkey(inv), documentRkey(42)].sort());
			expect(deletes).not.toContain(documentRkey(pub));
		}
	);

	it('fail-closed pass withdraws when ownership can’t be determined, keeps only an affirmative other-site record', async () => {
		const { db, inv, hidden } = await seeded();
		const { calls, fetchFn } = fakePds({
			failOn: 'com.atproto.repo.listRecords',
			records: { [documentRkey(inv)]: 'ERROR', [documentRkey(hidden)]: 'at://did:plc:other/site.standard.publication/x' }
		});
		await syncStandardSite(db, ENV, ORIGIN, fetchFn);
		const deletes = calls.filter((c) => c.url.endsWith('deleteRecord')).map((c) => c.body?.rkey);
		expect(deletes).toEqual([documentRkey(inv)]);
	});

	it('stops and reports the first failure', async () => {
		const { db } = await seeded();
		const { calls, fetchFn } = fakePds({ failOn: 'com.atproto.repo.putRecord' });
		expect(await syncStandardSite(db, ENV, ORIGIN, fetchFn)).toEqual({ ok: false, code: 'InvalidRequest', detail: 'nope' });
		expect(calls.filter((c) => c.url.endsWith('putRecord'))).toHaveLength(1);
	});

	it('refuses a session for a different account', async () => {
		const { db } = await seeded();
		const { calls, fetchFn } = fakePds({ sessionDid: 'did:plc:someoneelsexxxxxxxxxxxxx' });
		const result = await syncStandardSite(db, ENV, ORIGIN, fetchFn);
		expect(result).toMatchObject({ ok: false, code: 'BAD_RESPONSE' });
		expect(calls.filter((c) => c.url.includes('putRecord'))).toHaveLength(0);
	});

	it('reports a bad app password from createSession', async () => {
		const { db } = await seeded();
		const { fetchFn } = fakePds({ failOn: 'com.atproto.server.createSession' });
		expect(await syncStandardSite(db, ENV, ORIGIN, fetchFn)).toMatchObject({ ok: false, code: 'InvalidRequest' });
		expect(await getSection(db, 1)).not.toBeNull();
	});
});

describe('resolvePds', () => {
	const doc = (endpoint: string) => async () =>
		new Response(JSON.stringify({ service: [{ id: '#atproto_pds', type: 'AtprotoPersonalDataServer', serviceEndpoint: endpoint }] }), { status: 200 });

	it('reads the PDS from plc.directory for did:plc', async () => {
		const seen: string[] = [];
		const f = async (u: string) => (seen.push(u), doc('https://airlock.ltd/')());
		expect(await resolvePds(DID, {}, f)).toEqual({ ok: true, pds: 'https://airlock.ltd' });
		expect(seen).toEqual([`https://plc.directory/${DID}`]);
	});

	it('reads did.json for did:web', async () => {
		const seen: string[] = [];
		const f = async (u: string) => (seen.push(u), doc('https://pds.example.org')());
		expect(await resolvePds('did:web:example.org', {}, f)).toEqual({ ok: true, pds: 'https://pds.example.org' });
		expect(seen).toEqual(['https://example.org/.well-known/did.json']);
	});

	it('uses an https override without a lookup, and rejects a non-https one', async () => {
		const f = async () => {
			throw new Error('no network expected');
		};
		expect(await resolvePds(DID, { STANDARD_SITE_PDS: 'https://pds.example.com/' }, f)).toEqual({ ok: true, pds: 'https://pds.example.com' });
		expect(await resolvePds(DID, { STANDARD_SITE_PDS: 'http://pds.example.com' }, f)).toMatchObject({ ok: false, code: 'BAD_CONFIG' });
	});

	it('fails clearly when the document has no https PDS or the lookup fails', async () => {
		expect(await resolvePds(DID, {}, doc('http://insecure.example'))).toMatchObject({ ok: false, code: 'DID_RESOLUTION' });
		expect(await resolvePds(DID, {}, async () => new Response('nope', { status: 404 }))).toMatchObject({ ok: false, code: 'DID_RESOLUTION' });
	});
});

describe('session reuse', () => {
	it('signs in once across back-to-back syncs', async () => {
		const { db } = await seeded();
		const { calls, fetchFn } = fakePds();
		await syncStandardSite(db, ENV, ORIGIN, fetchFn);
		await syncStandardSite(db, ENV, ORIGIN, fetchFn);
		expect(calls.filter((c) => c.url.endsWith('createSession'))).toHaveLength(1);
	});

	it('re-signs once when a reused token has expired, then completes', async () => {
		const { db } = await seeded();
		const expired = new Set<string>();
		const { calls, fetchFn } = fakePds({ expired });
		await syncStandardSite(db, ENV, ORIGIN, fetchFn);
		expired.add('jwt1');
		expect(await syncStandardSite(db, ENV, ORIGIN, fetchFn)).toMatchObject({ ok: true, published: 1 });
		expect(calls.filter((c) => c.url.endsWith('createSession'))).toHaveLength(2);
	});
});

describe('last sync record', () => {
	const store = () => {
		const m = new Map<string, string>();
		return { m, kv: { get: async (k: string) => m.get(k) ?? null, put: async (k: string, v: string) => void m.set(k, v) } };
	};

	it('round-trips ok and failure outcomes without detail text', async () => {
		const { m, kv } = store();
		await recordLastSync(kv, { ok: false, code: 'RateLimitExceeded', detail: 'secret-ish detail' }, new Date('2026-12-05T04:00:00Z'));
		expect(await readLastSync(kv)).toEqual({ ok: false, at: '2026-12-05T04:00:00.000Z', code: 'RateLimitExceeded' });
		expect([...m.values()].join()).not.toContain('detail');
		await recordLastSync(kv, { ok: true, published: 2, removed: 0 }, new Date('2026-12-05T05:00:00Z'));
		expect(await readLastSync(kv)).toEqual({ ok: true, at: '2026-12-05T05:00:00.000Z' });
	});

	it('tolerates no store, junk, and a store that throws', async () => {
		expect(await readLastSync(undefined)).toBeNull();
		const { m, kv } = store();
		m.set('standard-site:last-sync', '{nope');
		expect(await readLastSync(kv)).toBeNull();
		await expect(
			recordLastSync({ get: async () => null, put: async () => Promise.reject(new Error('kv down')) }, { ok: true, published: 0, removed: 0 })
		).resolves.toBeUndefined();
	});
});
