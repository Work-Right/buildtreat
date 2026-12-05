import { describe, expect, it } from 'vitest';

import { sqliteD1 } from '../../src/lib/server/test/sqlite-d1.ts';
import { exportFromD1, insideGitWorkTree, parseCfQueryOutput, REGISTRATION_COLUMNS } from './export.ts';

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
});

describe('parseCfQueryOutput', () => {
	it('reads rows from `cf d1 query` JSON in either envelope', () => {
		expect(parseCfQueryOutput('[{"results":[{"x":1}],"success":true}]')).toEqual([{ x: 1 }]);
		expect(parseCfQueryOutput('{"result":[{"results":[{"x":2}]}]}')).toEqual([{ x: 2 }]);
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
