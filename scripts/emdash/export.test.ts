import { lstatSync, mkdtempSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import { sqliteD1 } from '../../src/lib/server/test/sqlite-d1.ts';
import {
	EXPORT_SQL,
	exportFromD1,
	insideGitWorkTree,
	parseCfQueryOutput,
	parseCfQueryResultSets,
	pathExists,
	REGISTRATION_COLUMNS,
	writePrivate
} from './export.ts';

const A = 'did:plc:aaaaaaaaaaaaaaaaaaaaaaaa';
const B = 'did:plc:bbbbbbbbbbbbbbbbbbbbbbbb';

async function seeded() {
	const db = sqliteD1();
	await db.prepare('INSERT INTO allowlist (handle, did) VALUES (?1, ?2), (?3, NULL)').bind('a.test', A, 'c.test').run();
	await db
		.prepare('INSERT INTO late_passes (handle, did, granted_at) VALUES (?1, ?2, ?3)')
		.bind('b.test', B, '2026-09-22T00:00:00Z')
		.run();
	await db
		.prepare(
			`INSERT INTO registrations (did, handle, name, email, status, dietary, support_need, support_amount,
			 support_contingent, waiver_version, coc_version, agreed_at, created_at, updated_at)
			 VALUES (?1, 'a.test', 'Alice', 'a@example.com', 'confirmed', '["vegan"]', 'partial', 450, 1, 'v2', 'v1',
			 '2026-08-30T00:00:00Z', '2026-08-29T00:00:00Z', '2026-08-30T00:00:00Z')`
		)
		.bind(A)
		.run();
	return db;
}

describe('exportFromD1', () => {
	it('emits the plugin import shape from the real schema', async () => {
		const out = await exportFromD1(await seeded(), 'form-1');
		expect(out.formId).toBe('form-1');
		expect(out.allowlist).toEqual([
			{ handle: 'a.test', did: A },
			{ handle: 'c.test', did: null }
		]);
		expect(out.latePasses).toEqual([{ handle: 'b.test', did: B, granted_at: '2026-09-22T00:00:00Z' }]);
		expect(out.registrations).toHaveLength(1);
		expect(out.registrations[0]).toMatchObject({
			did: A,
			name: 'Alice',
			dietary: '["vegan"]',
			support_amount: 450,
			support_contingent: 1,
			waiver_version: 'v2'
		});
		expect(Object.keys(out.registrations[0]!).sort()).toEqual([...REGISTRATION_COLUMNS].sort());
	});

	it('selects every column the registrations table has (migrations 0006 + 0008)', async () => {
		const db = sqliteD1();
		const { results } = await db.prepare('PRAGMA table_info(registrations)').all<{ name: string }>();
		expect(results.map((c) => c.name).sort()).toEqual([...REGISTRATION_COLUMNS].sort());
	});

	it('exports site sections, photo metadata and who\'s-coming curation', async () => {
		const db = await seeded();
		const { results: seededSections } = await db.prepare('SELECT COUNT(*) AS n FROM site_sections').all<{ n: number }>();
		await db
			.prepare(
				`INSERT INTO site_sections (title, body, visibility, position, updated_at, updated_by, kind, published_at)
				 VALUES ('Room list', 'Check email', 'invited', 99, '2026-11-15T00:00:00Z', ?1, 'update', '2026-11-15')`
			)
			.bind(A)
			.run();
		const { results: ids } = await db.prepare('SELECT MAX(id) AS id FROM site_sections').all<{ id: number }>();
		const sectionId = ids[0]!.id;
		await db
			.prepare(
				`INSERT INTO site_photos (id, section_id, alt, width, height, content_type, position, created_at)
				 VALUES ('0b5f3c1e-2d4a-4b8c-9e7f-1a2b3c4d5e6f', ?1, 'The pool', 800, 600, 'image/jpeg', 1, '2026-11-01T00:00:00Z')`
			)
			.bind(sectionId)
			.run();
		await db
			.prepare(`INSERT INTO site_featured (did, blurb, shown, position, updated_at) VALUES (?1, 'Builds feeds', 1, 1, '2026-11-02T00:00:00Z')`)
			.bind(A)
			.run();

		const out = await exportFromD1(db, 'form-1');
		expect(out.sections).toHaveLength(seededSections[0]!.n + 1);
		expect(out.sections.at(-1)).toEqual({
			id: sectionId,
			title: 'Room list',
			body: 'Check email',
			visibility: 'invited',
			position: 99,
			updated_at: '2026-11-15T00:00:00Z',
			updated_by: A,
			kind: 'update',
			published_at: '2026-11-15'
		});
		expect(out.photos).toEqual([
			{
				id: '0b5f3c1e-2d4a-4b8c-9e7f-1a2b3c4d5e6f',
				section_id: sectionId,
				alt: 'The pool',
				width: 800,
				height: 600,
				content_type: 'image/jpeg',
				position: 1,
				created_at: '2026-11-01T00:00:00Z'
			}
		]);
		expect(out.featured).toEqual([{ did: A, blurb: 'Builds feeds', shown: 1, position: 1, updated_at: '2026-11-02T00:00:00Z' }]);
	});

	it('exports the waitlist, promoted or not', async () => {
		const db = await seeded();
		await db
			.prepare(
				`INSERT INTO waitlist (did, handle, email, created_at, promoted_at) VALUES
				 (?1, 'b.test', 'b@example.com', '2026-09-01T00:00:00Z', NULL),
				 (?2, NULL, 'c@example.com', '2026-09-02T00:00:00Z', '2026-09-03T00:00:00Z')`
			)
			.bind(B, 'did:plc:cccccccccccccccccccccccc')
			.run();
		const out = await exportFromD1(db, 'form-1');
		expect(out.waitlist).toEqual([
			{ did: B, handle: 'b.test', email: 'b@example.com', created_at: '2026-09-01T00:00:00Z', promoted_at: null },
			{ did: 'did:plc:cccccccccccccccccccccccc', handle: null, email: 'c@example.com', created_at: '2026-09-02T00:00:00Z', promoted_at: '2026-09-03T00:00:00Z' }
		]);
	});

	it('selects every column the site tables have (migrations 0010 + 0011)', async () => {
		const db = sqliteD1();
		const cols = async (t: string) =>
			(await db.prepare(`PRAGMA table_info(${t})`).all<{ name: string }>()).results.map((c) => c.name).sort();
		const selected = (sql: string) => sql.replace(/^SELECT (.*) FROM .*$/, '$1').split(', ').sort();
		expect(selected(EXPORT_SQL.sections)).toEqual(await cols('site_sections'));
		expect(selected(EXPORT_SQL.photos)).toEqual(await cols('site_photos'));
		expect(selected(EXPORT_SQL.featured)).toEqual(await cols('site_featured'));
		expect(selected(EXPORT_SQL.waitlist)).toEqual(await cols('waitlist'));
	});

	it('refuses an empty form id', async () => {
		await expect(exportFromD1(sqliteD1(), '  ')).rejects.toThrow(/form id/i);
	});

	it('rejects rows that do not match the expected shape', async () => {
		const bad = {
			prepare: (sql: string) => ({
				all: async () => ({ results: sql.includes('allowlist') ? [{ handle: 42, did: null }] : [] })
			})
		};
		await expect(exportFromD1(bad, 'f')).rejects.toThrow(/allowlist/);
	});

	it('never puts row values (PII) in the error message', async () => {
		const bad = {
			prepare: (sql: string) => ({
				all: async () => ({
					results: sql.includes('FROM registrations') ? [{ did: 7, email: 'secret@example.com', phone: '555-0100' }] : []
				})
			})
		};
		const error = await exportFromD1(bad, 'f').catch((e: Error) => e);
		expect(String(error)).toMatch(/registrations row at index 0/);
		expect(String(error)).not.toMatch(/secret@example\.com|555-0100/);
	});
});

describe('parseCfQueryOutput', () => {
	it('reads rows from `cf d1 query` JSON in either envelope', () => {
		expect(parseCfQueryOutput('[{"results":[{"x":1}],"success":true}]')).toEqual([{ x: 1 }]);
		expect(parseCfQueryOutput('{"result":[{"results":[{"x":2}]}]}')).toEqual([{ x: 2 }]);
	});
	it('returns every result set of a batched query, in order', () => {
		expect(parseCfQueryResultSets('[{"results":[{"a":1}]},{"results":[]},{"results":[{"c":3}]}]')).toEqual([[{ a: 1 }], [], [{ c: 3 }]]);
		expect(() => parseCfQueryResultSets('[{"results":[]},{"nope":1}]')).toThrow(/unexpected/i);
	});
	it('never quotes the output in errors (it is the PII export)', () => {
		const leaky = '[{"results":[{"email":"secret@example.com"}]},{"nope":"555-0100"}]';
		const notJson = 'warning: blah\n[{"results":[{"email":"secret@example.com"}]}]';
		for (const out of [leaky, notJson]) {
			const error = (() => {
				try {
					parseCfQueryResultSets(out);
				} catch (e) {
					return String(e);
				}
				return '';
			})();
			expect(error).toMatch(/unexpected cf d1 query output/i);
			expect(error).not.toMatch(/secret@example\.com|555-0100/);
		}
	});
	it('throws on an unexpected payload', () => {
		expect(() => parseCfQueryOutput('{"errors":[{"message":"nope"}]}')).toThrow(/unexpected/i);
	});
});

describe('insideGitWorkTree', () => {
	it('refuses paths in this repo or any other checkout, allows scratch space', () => {
		expect(insideGitWorkTree(`${process.cwd()}/x.json`)).toBe(true);
		expect(insideGitWorkTree(`${process.cwd()}/nested/new/dir/x.json`)).toBe(true);
		expect(insideGitWorkTree('/tmp/gathering-import-test/x.json')).toBe(false);
	});
	it('fails closed when git itself cannot answer (e.g. git not on PATH)', () => {
		const saved = process.env.PATH;
		process.env.PATH = '';
		try {
			expect(insideGitWorkTree('/tmp/gathering-import-test/x.json')).toBe(true);
		} finally {
			process.env.PATH = saved;
		}
	});
	it('answers for the target path even when GIT_DIR points elsewhere (inside git hooks)', () => {
		const saved = process.env.GIT_DIR;
		process.env.GIT_DIR = `${process.cwd()}/.git`;
		try {
			expect(insideGitWorkTree('/tmp/gathering-import-test/x.json')).toBe(false);
		} finally {
			if (saved === undefined) delete process.env.GIT_DIR;
			else process.env.GIT_DIR = saved;
		}
	});
});

describe('writePrivate', () => {
	it('creates the file 0600 and refuses an existing path or symlink', () => {
		const dir = mkdtempSync(join(tmpdir(), 'gathering-export-'));
		try {
			const out = join(dir, 'out.json');
			writePrivate(out, '{}');
			expect(statSync(out).mode & 0o777).toBe(0o600);
			expect(() => writePrivate(out, '{}')).toThrow(/already exists/);

			const target = join(dir, 'target.json');
			writeFileSync(target, 'x', { mode: 0o644 });
			const link = join(dir, 'link.json');
			symlinkSync(target, link);
			expect(() => writePrivate(link, '{"pii":true}')).toThrow(/already exists/);
			expect(pathExists(out)).toBe(true);
			expect(pathExists(join(dir, 'missing.json'))).toBe(false);
			rmSync(target);
			expect(pathExists(link)).toBe(true); // dangling symlink still counts
			expect(lstatSync(link).isSymbolicLink()).toBe(true);
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});
});
