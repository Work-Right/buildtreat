/**
 * Export buildtreat's D1 invite, registration and site data in the shape the
 * EmDash gathering plugin's admin `import` route takes
 * (`Work-Right/emdash-plugin-gathering`, src/import.ts `BuildtreatExport`).
 *
 * Read-only: seven SELECTs (invites, late passes, registrations, the waitlist, and the site's
 * sections, photo metadata and who's-coming curation). Public sections are
 * exported too; the plugin skips them with a note (they become EmDash
 * content), which lists what to recreate in EmDash. Photo bytes aren't here:
 * they move bucket to bucket (the plugin README). The output holds registrant PII (emails, phone
 * numbers, emergency contacts), so the CLI writes it with mode 0600 and
 * refuses any path inside a git checkout.
 *
 * CLI (production, via the logged-in `cf` CLI, one batched read):
 *   node scripts/emdash/export.ts --form-id <plugin form id> --out /tmp/gathering-import.json
 * `--database-id` defaults to the `DB` binding's id in wrangler.jsonc.
 */

import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, lstatSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/** Every column of `registrations` (migrations 0006 + 0008), selected explicitly. */
export const REGISTRATION_COLUMNS = [
	'did',
	'handle',
	'name',
	'email',
	'status',
	'phone',
	'emergency_name',
	'emergency_phone',
	'dietary',
	'dietary_other',
	'accessibility',
	'notes',
	'travel_arrival',
	'travel_departure',
	'travel_mode',
	'travel_details',
	'waiver_version',
	'coc_version',
	'agreed_at',
	'created_at',
	'updated_at',
	'support_need',
	'support_amount',
	'support_contingent'
] as const;

export const EXPORT_SQL = {
	allowlist: 'SELECT handle, did FROM allowlist ORDER BY handle',
	latePasses: 'SELECT handle, did, granted_at FROM late_passes ORDER BY handle',
	registrations: `SELECT ${REGISTRATION_COLUMNS.join(', ')} FROM registrations ORDER BY did`,
	sections: 'SELECT id, title, body, visibility, position, updated_at, updated_by, kind, published_at FROM site_sections ORDER BY id',
	photos: 'SELECT id, section_id, alt, width, height, content_type, position, created_at FROM site_photos ORDER BY section_id, position',
	featured: 'SELECT did, blurb, shown, position, updated_at FROM site_featured ORDER BY position',
	waitlist: 'SELECT did, handle, email, created_at, promoted_at FROM waitlist ORDER BY created_at'
} as const;

/** Statement order in the batch, and so in `cf`'s result sets. */
const EXPORT_ORDER = ['allowlist', 'latePasses', 'registrations', 'sections', 'photos', 'featured', 'waitlist'] as const;

type Row = Record<string, unknown>;

export interface ExportSection {
	id: number;
	title: string;
	body: string;
	visibility: 'public' | 'invited' | 'hidden';
	position: number;
	updated_at: string;
	updated_by: string;
	kind: 'section' | 'update';
	published_at: string | null;
}

export interface ExportPhoto {
	id: string;
	section_id: number;
	alt: string;
	width: number;
	height: number;
	content_type: string;
	position: number;
	created_at: string;
}

export interface ExportFeatured {
	did: string;
	blurb: string;
	shown: 0 | 1;
	position: number;
	updated_at: string;
}

/** A `waitlist` row (migration 0003); holds the joiner's email. */
export interface ExportWaitlist {
	did: string;
	handle: string | null;
	email: string;
	created_at: string;
	promoted_at: string | null;
}

/** The plugin's `BuildtreatExport` (src/import.ts). */
export interface GatheringImport {
	formId: string;
	allowlist: Array<{ handle: string; did: string | null }>;
	latePasses: Array<{ handle: string; did: string | null; granted_at: string }>;
	registrations: Row[];
	sections: ExportSection[];
	photos: ExportPhoto[];
	featured: ExportFeatured[];
	waitlist: ExportWaitlist[];
}

type RawRows = Record<(typeof EXPORT_ORDER)[number], unknown[]>;

/** The subset of D1 used here, so tests and the CLI can share one path. */
export interface RowSource {
	prepare(sql: string): { all(): Promise<{ results: unknown[] }> };
}

const isStr = (v: unknown): v is string => typeof v === 'string';
const isNullableStr = (v: unknown): v is string | null => v === null || typeof v === 'string';
const isInt = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v);

function check<T>(table: string, rows: unknown[], ok: (r: Row) => boolean, map: (r: Row) => T): T[] {
	return rows.map((raw, i) => {
		const r = raw as Row;
		if (r === null || typeof r !== 'object' || !ok(r)) {
			// Name the table and index only: rows carry registrant PII and this message reaches stderr.
			throw new Error(`Unexpected ${table} row at index ${i}; columns: ${r && typeof r === 'object' ? Object.keys(r).join(', ') : typeof raw}`);
		}
		return map(r);
	});
}

export function toGatheringImport(formId: string, rows: RawRows): GatheringImport {
	if (!formId.trim()) throw new Error('A plugin form id is required (--form-id).');
	return {
		formId: formId.trim(),
		allowlist: check(
			'allowlist',
			rows.allowlist,
			(r) => isStr(r.handle) && isNullableStr(r.did),
			(r) => ({ handle: r.handle as string, did: r.did as string | null })
		),
		latePasses: check(
			'late_passes',
			rows.latePasses,
			(r) => isStr(r.handle) && isNullableStr(r.did) && isStr(r.granted_at),
			(r) => ({ handle: r.handle as string, did: r.did as string | null, granted_at: r.granted_at as string })
		),
		registrations: check(
			'registrations',
			rows.registrations,
			(r) => isStr(r.did) && REGISTRATION_COLUMNS.every((c) => c in r),
			(r) => Object.fromEntries(REGISTRATION_COLUMNS.map((c) => [c, r[c] ?? null]))
		),
		sections: check(
			'site_sections',
			rows.sections,
			(r) =>
				isInt(r.id) &&
				isStr(r.title) &&
				isStr(r.body) &&
				(r.visibility === 'public' || r.visibility === 'invited' || r.visibility === 'hidden') &&
				isInt(r.position) &&
				isStr(r.updated_at) &&
				isStr(r.updated_by) &&
				(r.kind === 'section' || r.kind === 'update') &&
				isNullableStr(r.published_at),
			(r) => ({
				id: r.id as number,
				title: r.title as string,
				body: r.body as string,
				visibility: r.visibility as ExportSection['visibility'],
				position: r.position as number,
				updated_at: r.updated_at as string,
				updated_by: r.updated_by as string,
				kind: r.kind as ExportSection['kind'],
				published_at: r.published_at as string | null
			})
		),
		photos: check(
			'site_photos',
			rows.photos,
			(r) =>
				isStr(r.id) &&
				isInt(r.section_id) &&
				isStr(r.alt) &&
				isInt(r.width) &&
				isInt(r.height) &&
				isStr(r.content_type) &&
				isInt(r.position) &&
				isStr(r.created_at),
			(r) => ({
				id: r.id as string,
				section_id: r.section_id as number,
				alt: r.alt as string,
				width: r.width as number,
				height: r.height as number,
				content_type: r.content_type as string,
				position: r.position as number,
				created_at: r.created_at as string
			})
		),
		featured: check(
			'site_featured',
			rows.featured,
			(r) => isStr(r.did) && isStr(r.blurb) && (r.shown === 0 || r.shown === 1) && isInt(r.position) && isStr(r.updated_at),
			(r) => ({
				did: r.did as string,
				blurb: r.blurb as string,
				shown: r.shown as 0 | 1,
				position: r.position as number,
				updated_at: r.updated_at as string
			})
		),
		waitlist: check(
			'waitlist',
			rows.waitlist,
			(r) => isStr(r.did) && isNullableStr(r.handle) && isStr(r.email) && isStr(r.created_at) && isNullableStr(r.promoted_at),
			(r) => ({
				did: r.did as string,
				handle: r.handle as string | null,
				email: r.email as string,
				created_at: r.created_at as string,
				promoted_at: r.promoted_at as string | null
			})
		)
	};
}

export async function exportFromD1(db: RowSource, formId: string): Promise<GatheringImport> {
	if (!formId.trim()) throw new Error('A plugin form id is required (--form-id).');
	const results = await Promise.all(EXPORT_ORDER.map((k) => db.prepare(EXPORT_SQL[k]).all()));
	return toGatheringImport(formId, Object.fromEntries(EXPORT_ORDER.map((k, i) => [k, results[i]!.results])) as RawRows);
}

/**
 * Every result set from `cf d1 query --sql …` output (`[{ results, success, meta }, …]`),
 * in statement order. Errors never quote the output: it is the export, so it
 * holds registrant PII.
 */
export function parseCfQueryResultSets(stdout: string): Row[][] {
	let parsed: unknown;
	try {
		parsed = JSON.parse(stdout);
	} catch {
		throw new Error(`Unexpected cf d1 query output: not JSON (${stdout.length} bytes).`);
	}
	const envelope = Array.isArray(parsed)
		? parsed
		: parsed !== null && typeof parsed === 'object' && Array.isArray((parsed as { result?: unknown }).result)
			? (parsed as { result: unknown[] }).result
			: null;
	if (!envelope || envelope.length === 0 || !envelope.every((e) => Array.isArray((e as { results?: unknown })?.results))) {
		const keys = parsed !== null && typeof parsed === 'object' ? Object.keys(parsed).join(', ') : typeof parsed;
		throw new Error(`Unexpected cf d1 query output shape (top-level: ${keys}).`);
	}
	return envelope.map((e) => (e as { results: Row[] }).results);
}

/** Rows from a single-statement `cf d1 query --sql …` call. */
export function parseCfQueryOutput(stdout: string): Row[] {
	return parseCfQueryResultSets(stdout)[0]!;
}

/**
 * Export production through the logged-in `cf` CLI. The SELECTs go in
 * one `--sql` call, which `cf` documents as "executed as a batch". D1
 * documents batches as one SQLite transaction (Worker `batch()` docs), so the
 * reads share a snapshot instead of letting a write land between them.
 * The REST path isn't separately documented as transactional, so if
 * registrations could still be changing, compare counts with /organizer
 * after the run (emdash/AGENTS.md step 4).
 */
export function exportFromCf(databaseId: string, formId: string): GatheringImport {
	const sql = EXPORT_ORDER.map((k) => EXPORT_SQL[k]).join('; ');
	const stdout = execFileSync('cf', ['d1', 'query', databaseId, '--sql', sql], {
		encoding: 'utf8',
		maxBuffer: 64 * 1024 * 1024
	});
	const sets = parseCfQueryResultSets(stdout);
	if (sets.length !== EXPORT_ORDER.length) {
		throw new Error(`Expected ${EXPORT_ORDER.length} result sets from the export batch, got ${sets.length}.`);
	}
	return toGatheringImport(formId, Object.fromEntries(EXPORT_ORDER.map((k, i) => [k, sets[i]!])) as RawRows);
}

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

function defaultDatabaseId(): string {
	const wrangler = readFileSync(resolve(REPO_ROOT, 'wrangler.jsonc'), 'utf8');
	const match = /"binding"\s*:\s*"DB"[\s\S]*?"database_id"\s*:\s*"([0-9a-f-]{36})"/.exec(wrangler)
		?? /"database_id"\s*:\s*"([0-9a-f-]{36})"[\s\S]*?"binding"\s*:\s*"DB"/.exec(wrangler);
	if (!match?.[1]) throw new Error('Could not find the DB database_id in wrangler.jsonc; pass --database-id.');
	return match[1];
}

/** True when `path` would land inside any git working tree (this repo or another checkout). */
export function insideGitWorkTree(path: string): boolean {
	const rel = relative(REPO_ROOT, path);
	if (!rel.startsWith('..') && !rel.startsWith('/')) return true;
	let dir = dirname(path);
	while (!existsSync(dir)) dir = dirname(dir);
	// Drop GIT_DIR and friends (set inside git hooks), or git answers for that repo instead of `dir`.
	const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('GIT_')));
	const res = spawnSync('git', ['-C', dir, 'rev-parse', '--is-inside-work-tree'], { encoding: 'utf8', env });
	if (res.status === 0) return res.stdout.trim() === 'true';
	// Fail closed: only git's explicit "not a git repository" answer counts as outside a checkout.
	// Anything else (git missing, dubious ownership, …) is treated as inside.
	return !(res.status === 128 && /not a git repository/i.test(res.stderr ?? ''));
}

/**
 * Write PII to a new file readable only by the owner. `wx` refuses an existing
 * path, including a symlink, so stale permissions or a redirected target can't
 * apply; the chmod covers a restrictive-but-not-0600 umask.
 */
export function writePrivate(path: string, contents: string): void {
	try {
		writeFileSync(path, contents, { mode: 0o600, flag: 'wx' });
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === 'EEXIST') {
			throw new Error(`${path} already exists. Delete it (it may hold an earlier export) and run again.`);
		}
		throw error;
	}
	chmodSync(path, 0o600);
}

/** True for any existing entry at `path`, including a dangling symlink. */
export function pathExists(path: string): boolean {
	try {
		lstatSync(path);
		return true;
	} catch {
		return false;
	}
}

function arg(argv: string[], name: string): string | undefined {
	const i = argv.indexOf(name);
	return i >= 0 ? argv[i + 1] : undefined;
}

async function main(argv: string[]): Promise<void> {
	const formId = arg(argv, '--form-id');
	const out = arg(argv, '--out');
	if (!formId || !out) {
		console.error('Usage: node scripts/emdash/export.ts --form-id <id> --out <path outside the repo> [--database-id <uuid>]');
		process.exit(2);
	}
	const outPath = resolve(out);
	if (insideGitWorkTree(outPath)) {
		console.error(`Refusing to write registrant PII inside a git checkout (${outPath}). Choose a path like /tmp/gathering-import.json.`);
		process.exit(2);
	}
	// Fail before reading production; writePrivate's `wx` still guards the write itself.
	if (pathExists(outPath)) {
		console.error(`${outPath} already exists. Delete it (it may hold an earlier export) and run again.`);
		process.exit(2);
	}
	const data = exportFromCf(arg(argv, '--database-id') ?? defaultDatabaseId(), formId);
	writePrivate(outPath, JSON.stringify(data, null, 2) + '\n');
	console.log(
		`Wrote ${outPath}: ${data.allowlist.length} allowlist, ${data.latePasses.length} late passes, ${data.registrations.length} registrations, ` +
			`${data.sections.length} sections/updates, ${data.photos.length} photos, ${data.featured.length} featured, ${data.waitlist.length} waitlist.`
	);
}

if (import.meta.main) {
	main(process.argv.slice(2)).catch((error: unknown) => {
		console.error(error instanceof Error ? error.message : error);
		process.exit(1);
	});
}
