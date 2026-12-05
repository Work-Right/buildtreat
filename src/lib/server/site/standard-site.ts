import type { D1Database } from '@cloudflare/workers-types';
import { buildersToPlain } from '$lib/markdown/builders';
import { retreat, siteHome } from '$lib/content';
import { listUpdates, type Section } from './sections';
import { encodeTid } from './tid';

/**
 * standard.site publishing (https://standard.site): the retreat site as a
 * `site.standard.publication` record and each **public** update as a
 * `site.standard.document`, written to the publisher's repo.
 *
 * Shape of the integration:
 * - Records live in the repo of `STANDARD_SITE_DID`, written with an app
 *   password (`STANDARD_SITE_APP_PASSWORD`). The organizer's OAuth session
 *   is identity-only (`atproto` scope), so it can't write records — the same
 *   reason DM broadcasts use an app password (`messaging/bsky-dm.ts`).
 * - Record keys are deterministic TIDs (`tid.ts`): the publication has one
 *   fixed key, each update's key comes from its row id. Publishing is an
 *   idempotent `putRecord`, and the site never stores what it wrote.
 * - `syncStandardSite` reconciles the repo with the database: put the
 *   publication, put every public update, delete this publication's
 *   documents that are no longer public (or no longer exist).
 * - Invited and hidden updates are never written. Records are public.
 * - Verification: `/.well-known/site.standard.publication` returns
 *   `publicationUri`, and `/updates/[id]` carries
 *   `<link rel="site.standard.document">` for public updates.
 * - No `content` union entry: standard.site leaves the format open and no
 *   markdown type is standard; readers get `textContent` + the canonical URL.
 */

export const PUBLICATION_NSID = 'site.standard.publication';
export const DOCUMENT_NSID = 'site.standard.document';

/** The slice of Platform env this module reads. */
export interface StandardSiteEnv {
	/** Publisher's DID; records live in this repo. Public (a wrangler var). */
	STANDARD_SITE_DID?: string;
	/** App password for that account (a wrangler secret). */
	STANDARD_SITE_APP_PASSWORD?: string;
	/** PDS origin override; by default it's read from the DID document. */
	STANDARD_SITE_PDS?: string;
}

/** Fixed host for did:plc documents (never derived from input). */
const PLC_DIRECTORY = 'https://plc.directory';
const DID_RE = /^did:(plc:[a-z2-7]{24}|web:[a-zA-Z0-9.%-]+)$/;

/** Publication key: a fixed TID (the project's start, 2026-08-04). */
const PUBLICATION_MICROS = BigInt(Date.UTC(2026, 7, 4)) * 1000n;
/** Document keys: a fixed base (the retreat's first day) plus the update id. */
const DOCUMENT_BASE_MICROS = BigInt(Date.UTC(2026, 11, 4)) * 1000n;

export function publisherDid(env: StandardSiteEnv): string | null {
	const did = env.STANDARD_SITE_DID?.trim();
	return did && DID_RE.test(did) ? did : null;
}

/** Both the DID and the app password are set: the integration is on. */
export function standardSiteConfigured(env: StandardSiteEnv): boolean {
	return publisherDid(env) !== null && Boolean(env.STANDARD_SITE_APP_PASSWORD);
}

export const publicationRkey = (): string => encodeTid(PUBLICATION_MICROS, 0);
export const documentRkey = (updateId: number): string => encodeTid(DOCUMENT_BASE_MICROS + BigInt(updateId), 1);

export const publicationUri = (did: string): string => `at://${did}/${PUBLICATION_NSID}/${publicationRkey()}`;
export const documentUri = (did: string, updateId: number): string => `at://${did}/${DOCUMENT_NSID}/${documentRkey(updateId)}`;

/** The update's own page; also the document's `path`. */
export const updatePath = (updateId: number): string => `/updates/${updateId}`;

/** Only public updates are published. */
export function isPublishable(s: Section): s is Section & { publishedAt: string } {
	return s.kind === 'update' && s.visibility === 'public' && s.publishedAt !== null;
}

/**
 * Markdown → plain text for `textContent` / `description`: links keep their
 * text, emphasis and heading/quote markers go, list items become "• ",
 * paragraphs stay separated by a blank line.
 */
export function plainText(markdown: string): string {
	return buildersToPlain(markdown)
		.replace(/\r\n?/g, '\n')
		.replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
		.replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
		.split('\n')
		.map((line) =>
			line
				.replace(/^\s{0,3}#{1,6}\s+/, '')
				.replace(/^\s{0,3}>\s?/, '')
				.replace(/^(\s*)[-*+]\s+/, '$1• ')
				.replace(/(\*\*|__)(.+?)\1/g, '$2')
				.replace(/(^|[^\w*])[*_]([^*_\n]+)[*_](?=[^\w*]|$)/g, '$1$2')
				.replace(/`([^`]*)`/g, '$1')
				.trimEnd()
		)
		.join('\n')
		.replace(/\n{3,}/g, '\n\n')
		.trim();
}

/** Short excerpt: the first paragraph, cut at a word near `max` chars. */
export function excerpt(text: string, max = 280): string {
	const first = text.split('\n\n')[0].replace(/\s+/g, ' ').trim();
	if (first.length <= max) return first;
	const cut = first.slice(0, max);
	const space = cut.lastIndexOf(' ');
	return `${(space > max * 0.6 ? cut.slice(0, space) : cut).trimEnd()}…`;
}

/** Noon Pacific (20:00 UTC in December) on the update's calendar date. */
export function publishedAtIso(date: string): string {
	return `${date}T20:00:00.000Z`;
}

/** Strip trailing slashes from the site origin (standard.site asks for none). */
const baseUrl = (origin: string): string => origin.replace(/\/+$/, '');

export function publicationRecord(origin: string): Record<string, unknown> {
	return {
		$type: PUBLICATION_NSID,
		url: baseUrl(origin),
		name: retreat.name,
		description: siteHome.fallbackDescription,
		preferences: { showInDiscover: true }
	};
}

export function documentRecord(update: Section & { publishedAt: string }, did: string): Record<string, unknown> {
	const text = plainText(update.body);
	const description = excerpt(text);
	const edited = new Date(update.updatedAt);
	return {
		$type: DOCUMENT_NSID,
		site: publicationUri(did),
		path: updatePath(update.id),
		title: update.title,
		publishedAt: publishedAtIso(update.publishedAt),
		...(Number.isNaN(edited.getTime()) ? {} : { updatedAt: edited.toISOString() }),
		...(description ? { description } : {}),
		...(text ? { textContent: text } : {})
	};
}

/* ── XRPC with an app-password session ─────────────────────────────── */

export interface PublishSession {
	/** The publisher's PDS: sign-in and repo writes both go here. */
	pds: string;
	did: string;
	accessJwt: string;
}

export type SyncResult =
	| { ok: true; published: number; removed: number }
	| { ok: false; code: string; detail?: string };

type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

async function xrpcErrorCode(res: Response): Promise<{ code: string; detail?: string }> {
	try {
		const body = (await res.json()) as { error?: unknown; message?: unknown };
		return {
			code: typeof body.error === 'string' ? body.error : `HTTP_${res.status}`,
			...(typeof body.message === 'string' ? { detail: body.message } : {})
		};
	} catch {
		return { code: `HTTP_${res.status}` };
	}
}

/**
 * Where the publisher's repo lives: the override, else the `#atproto_pds`
 * service in the DID document — plc.directory for did:plc, the domain's
 * did.json for did:web (the DID itself comes from config, not input).
 */
export async function resolvePds(
	did: string,
	env: StandardSiteEnv,
	fetchFn: FetchLike = fetch
): Promise<{ ok: true; pds: string } | { ok: false; code: string; detail?: string }> {
	const override = env.STANDARD_SITE_PDS?.trim();
	if (override) {
		try {
			const url = new URL(override);
			if (url.protocol === 'https:') return { ok: true, pds: url.origin };
		} catch {
			/* reported below */
		}
		return { ok: false, code: 'BAD_CONFIG', detail: 'STANDARD_SITE_PDS must be an https URL' };
	}
	const docUrl = did.startsWith('did:plc:')
		? `${PLC_DIRECTORY}/${did}`
		: `https://${decodeURIComponent(did.slice('did:web:'.length))}/.well-known/did.json`;
	let res: Response;
	try {
		res = await fetchFn(docUrl, { signal: AbortSignal.timeout(10_000), headers: { Accept: 'application/json' } });
	} catch (e) {
		return { ok: false, code: 'NETWORK', detail: String(e) };
	}
	if (!res.ok) return { ok: false, code: 'DID_RESOLUTION', detail: `HTTP ${res.status} from ${new URL(docUrl).host}` };
	let doc: unknown;
	try {
		doc = await res.json();
	} catch {
		return { ok: false, code: 'DID_RESOLUTION', detail: 'DID document is not JSON' };
	}
	const pds = pdsFromDidDoc(doc);
	return pds ? { ok: true, pds } : { ok: false, code: 'DID_RESOLUTION', detail: 'DID document names no https PDS' };
}

/** The `#atproto_pds` endpoint from a DID document, if it has one. */
function pdsFromDidDoc(doc: unknown): string | null {
	const services = (doc as { service?: unknown })?.service;
	if (!Array.isArray(services)) return null;
	for (const s of services as Array<{ id?: unknown; type?: unknown; serviceEndpoint?: unknown }>) {
		if ((s.id === '#atproto_pds' || s.type === 'AtprotoPersonalDataServer') && typeof s.serviceEndpoint === 'string') {
			try {
				const url = new URL(s.serviceEndpoint);
				if (url.protocol === 'https:') return url.origin;
			} catch {
				/* malformed endpoint: try the next service entry */
			}
		}
	}
	return null;
}

export async function createPublishSession(
	env: StandardSiteEnv,
	fetchFn: FetchLike = fetch
): Promise<{ ok: true; session: PublishSession } | { ok: false; code: string; detail?: string }> {
	const did = publisherDid(env);
	if (!did || !env.STANDARD_SITE_APP_PASSWORD) return { ok: false, code: 'NOT_CONFIGURED' };
	const resolved = await resolvePds(did, env, fetchFn);
	if (!resolved.ok) return resolved;
	const host = resolved.pds;
	let res: Response;
	try {
		res = await fetchFn(`${host}/xrpc/com.atproto.server.createSession`, {
			method: 'POST',
			signal: AbortSignal.timeout(10_000),
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ identifier: did, password: env.STANDARD_SITE_APP_PASSWORD })
		});
	} catch (e) {
		return { ok: false, code: 'NETWORK', detail: String(e) };
	}
	if (!res.ok) return { ok: false, ...(await xrpcErrorCode(res)) };
	let body: { did?: unknown; accessJwt?: unknown; didDoc?: unknown };
	try {
		body = (await res.json()) as typeof body;
	} catch {
		return { ok: false, code: 'BAD_RESPONSE', detail: 'createSession returned non-JSON' };
	}
	if (typeof body.accessJwt !== 'string' || body.did !== did) {
		// A session for some other account would write records under the wrong DID.
		return { ok: false, code: 'BAD_RESPONSE', detail: 'createSession returned no token or a different account' };
	}
	return { ok: true, session: { pds: host, did, accessJwt: body.accessJwt } };
}

async function repoCall(
	session: PublishSession,
	nsid: string,
	init: { method: 'GET'; query: Record<string, string> } | { method: 'POST'; body: unknown },
	fetchFn: FetchLike
): Promise<{ ok: true; body: unknown } | { ok: false; code: string; detail?: string }> {
	const query = init.method === 'GET' ? `?${new URLSearchParams(init.query)}` : '';
	let res: Response;
	try {
		res = await fetchFn(`${session.pds}/xrpc/${nsid}${query}`, {
			method: init.method,
			signal: AbortSignal.timeout(10_000),
			headers: {
				Authorization: `Bearer ${session.accessJwt}`,
				...(init.method === 'POST' ? { 'Content-Type': 'application/json' } : {})
			},
			...(init.method === 'POST' ? { body: JSON.stringify(init.body) } : {})
		});
	} catch (e) {
		return { ok: false, code: 'NETWORK', detail: String(e) };
	}
	if (!res.ok) return { ok: false, ...(await xrpcErrorCode(res)) };
	try {
		return { ok: true, body: await res.json() };
	} catch {
		return { ok: false, code: 'BAD_RESPONSE', detail: `${nsid} returned non-JSON` };
	}
}

const putRecord = (s: PublishSession, collection: string, rkey: string, record: unknown, f: FetchLike) =>
	repoCall(s, 'com.atproto.repo.putRecord', { method: 'POST', body: { repo: s.did, collection, rkey, record } }, f);

/** Record keys of every document in the repo whose `site` is this publication. */
async function ourDocumentRkeys(
	session: PublishSession,
	fetchFn: FetchLike
): Promise<{ ok: true; rkeys: string[] } | { ok: false; code: string; detail?: string }> {
	const site = publicationUri(session.did);
	const rkeys: string[] = [];
	let cursor: string | undefined;
	// 100 per page; a retreat's worth of updates fits in one, the cap is a guard.
	for (let page = 0; page < 50; page++) {
		const listed = await repoCall(
			session,
			'com.atproto.repo.listRecords',
			{ method: 'GET', query: { repo: session.did, collection: DOCUMENT_NSID, limit: '100', ...(cursor ? { cursor } : {}) } },
			fetchFn
		);
		if (!listed.ok) return listed;
		const body = listed.body as { records?: Array<{ uri?: unknown; value?: { site?: unknown } }>; cursor?: unknown };
		for (const r of body.records ?? []) {
			if (typeof r.uri !== 'string' || r.value?.site !== site) continue;
			rkeys.push(r.uri.slice(r.uri.lastIndexOf('/') + 1));
		}
		if (typeof body.cursor !== 'string' || !body.records?.length) break;
		cursor = body.cursor;
	}
	return { ok: true, rkeys };
}

/** Rounds before a sync gives up on a database that keeps changing under it. */
const MAX_SYNC_ROUNDS = 4;

const deleteDocument = (session: PublishSession, rkey: string, fetchFn: FetchLike) =>
	repoCall(
		session,
		'com.atproto.repo.deleteRecord',
		{ method: 'POST', body: { repo: session.did, collection: DOCUMENT_NSID, rkey } },
		fetchFn
	);

/**
 * Bring the publisher's repo in line with the database. Safe to run any
 * time, repeatedly, and concurrently: puts are idempotent, and only
 * documents whose `site` is this publication are ever deleted.
 *
 * Overlapping runs (a background sync per save, plus Sync now) can't leave
 * a withdrawn update public or an old version on top: each round reads D1,
 * writes what differs from what this run knows is in the repo, and the run
 * only finishes on a round whose read — taken *after* its last write —
 * needs no writes. Any edit after that read starts its own sync, whose
 * writes land after all of this run's.
 *
 * Fails closed: if a run errors or gives up at any point after signing in
 * (even before it could list the repo), it withdraws every update that
 * isn't publishable *now* — keys derived from D1, plus any just-deleted ids
 * the caller passes — so a failure doesn't leave an invited, hidden or
 * deleted update public. (A failed sign-in can't write or delete anything;
 * the next save or Sync now reconciles.)
 */
/**
 * Sessions are reused across requests in this isolate (memory only — the
 * token is never stored at rest) so a burst of saves doesn't trip the PDS's
 * createSession rate limit. Reference PDS access tokens last ~2 h; reuse
 * stops well before, and an expired-token answer re-signs once.
 */
const SESSION_REUSE_MS = 60 * 60 * 1000;
let cachedSession: { key: string; session: PublishSession; until: number } | null = null;

/** Test hook: forget the isolate's cached session. */
export function resetPublishSessionCache(): void {
	cachedSession = null;
}

async function publishSession(
	env: StandardSiteEnv,
	fetchFn: FetchLike,
	fresh: boolean
): Promise<{ ok: true; session: PublishSession; reused: boolean } | { ok: false; code: string; detail?: string }> {
	const key = `${publisherDid(env)}|${env.STANDARD_SITE_PDS ?? ''}|${env.STANDARD_SITE_APP_PASSWORD ?? ''}`;
	if (!fresh && cachedSession && cachedSession.key === key && cachedSession.until > Date.now()) {
		return { ok: true, session: cachedSession.session, reused: true };
	}
	const created = await createPublishSession(env, fetchFn);
	if (!created.ok) return created;
	cachedSession = { key, session: created.session, until: Date.now() + SESSION_REUSE_MS };
	return { ok: true, session: created.session, reused: false };
}

const TOKEN_ERRORS = new Set(['ExpiredToken', 'InvalidToken', 'AuthMissing', 'HTTP_401']);

export async function syncStandardSite(
	db: D1Database,
	env: StandardSiteEnv,
	origin: string,
	fetchFn: FetchLike = fetch,
	/** Ids of updates just deleted from D1: their keys can't be derived from D1 any more. */
	opts: { deletedIds?: number[] } = {}
): Promise<SyncResult> {
	let signedIn = await publishSession(env, fetchFn, false);
	if (!signedIn.ok) return signedIn;
	let result = await syncWith(db, signedIn.session, origin, fetchFn, opts);
	// A reused token that has gone stale: sign in again once and redo the run.
	if (!result.ok && signedIn.reused && TOKEN_ERRORS.has(result.code)) {
		signedIn = await publishSession(env, fetchFn, true);
		if (!signedIn.ok) return signedIn;
		result = await syncWith(db, signedIn.session, origin, fetchFn, opts);
	}
	return result;
}

async function syncWith(
	db: D1Database,
	session: PublishSession,
	origin: string,
	fetchFn: FetchLike,
	opts: { deletedIds?: number[] }
): Promise<SyncResult> {
	// What this run knows may be in the repo: rkey → the record JSON it
	// wrote, or null when it can't be sure (listed, or a put that failed —
	// the write may still have landed).
	const known = new Map<string, string | null>();
	const result = await run(db, session, origin, known, fetchFn);
	if (!result.ok) {
		const deleted = new Set((opts.deletedIds ?? []).map(documentRkey));
		await withdrawUnpublishable(db, session, known, deleted, fetchFn);
	}
	return result;
}

/* ── last background result, for the console ─────────────────────────── */

export const LAST_SYNC_KEY = 'standard-site:last-sync';

export interface LastSync {
	ok: boolean;
	/** ISO instant the run finished. */
	at: string;
	code?: string;
}

/** Minimal KV surface (PROFILE_CACHE in production). */
export interface LastSyncStore {
	get(key: string): Promise<string | null>;
	put(key: string, value: string, opts?: { expirationTtl?: number }): Promise<void>;
}

/** Record a run's outcome (no detail text — codes only). Never throws. */
export async function recordLastSync(kv: LastSyncStore | undefined, result: SyncResult, now = new Date()): Promise<void> {
	if (!kv) return;
	const value: LastSync = { ok: result.ok, at: now.toISOString(), ...(result.ok ? {} : { code: result.code }) };
	try {
		await kv.put(LAST_SYNC_KEY, JSON.stringify(value), { expirationTtl: 60 * 60 * 24 * 30 });
	} catch (e) {
		console.error('standard.site: could not record last sync', e);
	}
}

export async function readLastSync(kv: LastSyncStore | undefined): Promise<LastSync | null> {
	if (!kv) return null;
	try {
		const raw = await kv.get(LAST_SYNC_KEY);
		if (!raw) return null;
		const v = JSON.parse(raw) as Partial<LastSync>;
		if (typeof v.ok !== 'boolean' || typeof v.at !== 'string') return null;
		return { ok: v.ok, at: v.at, ...(typeof v.code === 'string' ? { code: v.code } : {}) };
	} catch {
		return null;
	}
}

async function run(
	db: D1Database,
	session: PublishSession,
	origin: string,
	known: Map<string, string | null>,
	fetchFn: FetchLike
): Promise<SyncResult> {
	const pub = await putRecord(session, PUBLICATION_NSID, publicationRkey(), publicationRecord(origin), fetchFn);
	if (!pub.ok) return pub;
	const existing = await ourDocumentRkeys(session, fetchFn);
	if (!existing.ok) return existing;
	for (const k of existing.rkeys) known.set(k, null);
	return reconcile(db, session, known, fetchFn);
}

async function reconcile(
	db: D1Database,
	session: PublishSession,
	known: Map<string, string | null>,
	fetchFn: FetchLike
): Promise<SyncResult> {
	let removed = 0;
	for (let round = 0; round < MAX_SYNC_ROUNDS; round++) {
		let updates: Section[];
		try {
			updates = await listUpdates(db);
		} catch (e) {
			return { ok: false, code: 'DB_ERROR', detail: String(e) };
		}
		const desired = new Map(
			updates.filter(isPublishable).map((u) => [documentRkey(u.id), documentRecord(u, session.did)] as const)
		);
		let wrote = false;

		// Withdrawals first: a document that must go never waits on the puts.
		for (const rkey of [...known.keys()]) {
			if (desired.has(rkey)) continue;
			const del = await deleteDocument(session, rkey, fetchFn);
			if (!del.ok) return del;
			known.delete(rkey);
			removed++;
			wrote = true;
		}
		for (const [rkey, record] of desired) {
			const json = JSON.stringify(record);
			if (known.get(rkey) === json) continue;
			known.set(rkey, null);
			const put = await putRecord(session, DOCUMENT_NSID, rkey, record, fetchFn);
			if (!put.ok) return put;
			known.set(rkey, json);
			wrote = true;
		}
		if (!wrote) return { ok: true, published: desired.size, removed };
	}
	return { ok: false, code: 'UNSETTLED', detail: `updates kept changing for ${MAX_SYNC_ROUNDS} rounds; run Sync now again` };
}

/**
 * The fail-closed pass after any failed run (even one that never listed
 * the repo): best effort, never throws. Withdraws every document this run
 * knows of, plus — derived from D1, so it works without a listing — the key
 * of every update that isn't publishable now, and the keys of updates the
 * caller just deleted. Deleting a key that has no record is harmless. If
 * D1 can't be read, only the just-deleted keys are withdrawn (it can't tell
 * withdrawn from live); the next sync reconciles.
 */
async function withdrawUnpublishable(
	db: D1Database,
	session: PublishSession,
	known: Map<string, string | null>,
	deleted: Set<string>,
	fetchFn: FetchLike
): Promise<void> {
	// `known` keys are this publication's (listed with a matching `site`, or
	// written by this run); keys derived from ids are only candidates.
	const ours = new Set<string>();
	const candidates = new Set<string>(deleted);
	try {
		const updates = await listUpdates(db);
		const live = new Set(updates.filter(isPublishable).map((u) => documentRkey(u.id)));
		for (const u of updates) if (!isPublishable(u)) candidates.add(documentRkey(u.id));
		for (const rkey of known.keys()) if (!live.has(rkey)) ours.add(rkey);
	} catch (e) {
		console.error('standard.site fail-closed pass: D1 unreadable; withdrawing only just-deleted updates', e);
	}
	for (const rkey of candidates) {
		if (ours.has(rkey)) continue;
		if (known.has(rkey)) {
			ours.add(rkey);
			continue;
		}
		const owner = await ownership(session, rkey, fetchFn);
		if (owner === 'ours' || owner === 'unknown') ours.add(rkey);
	}
	for (const rkey of ours) {
		const del = await deleteDocument(session, rkey, fetchFn);
		if (!del.ok) console.error('standard.site fail-closed pass: delete failed', rkey, del.code);
	}
}

/**
 * Whose is the record at a derived key? Kept only on an affirmative answer:
 * it doesn't exist, or its `site` is another publication. Anything
 * indeterminate (network, server error, unreadable body) counts as ours and
 * is withdrawn — a withdrawn update must not stay public, and a key derived
 * from this site's own TID scheme colliding with another app's record would
 * need the same microsecond and clock id.
 */
async function ownership(session: PublishSession, rkey: string, fetchFn: FetchLike): Promise<'ours' | 'absent' | 'theirs' | 'unknown'> {
	const got = await repoCall(
		session,
		'com.atproto.repo.getRecord',
		{ method: 'GET', query: { repo: session.did, collection: DOCUMENT_NSID, rkey } },
		fetchFn
	);
	if (!got.ok) {
		if (got.code === 'RecordNotFound') return 'absent';
		console.error('standard.site fail-closed pass: getRecord failed; withdrawing anyway', rkey, got.code);
		return 'unknown';
	}
	const site = (got.body as { value?: { site?: unknown } }).value?.site;
	if (typeof site !== 'string') return 'unknown';
	return site === publicationUri(session.did) ? 'ours' : 'theirs';
}
