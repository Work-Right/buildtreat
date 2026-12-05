import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import { codeOfConduct, dietaryOptions, supportNeeds, travelModes, waiver } from '../../src/lib/content.ts';
import { SUPPORT_MAX } from '../../src/lib/registration/registration.ts';
import { REGISTRATION_COLUMNS } from './export.ts';
import { registrationFormDefinition, SEED_PATH } from './seed-form.ts';

const DEADLINE = '2026-09-21T06:59:59Z';
const def = registrationFormDefinition(DEADLINE);
const fields = def.pages.flatMap((p) => p.fields);
const byName = new Map(fields.map((f) => [f.name, f]));

/** Registration columns that become answers in the plugin import (src/import.ts there). */
const ANSWER_COLUMNS = REGISTRATION_COLUMNS.filter(
	(c) =>
		![
			'did',
			'handle',
			'status',
			'waiver_version',
			'coc_version',
			'agreed_at',
			'created_at',
			'updated_at'
		].includes(c)
);

describe('registrationFormDefinition', () => {
	it('has an answer field for every column the importer maps, and the two agreements', () => {
		for (const col of ANSWER_COLUMNS) expect(byName.has(col), col).toBe(true);
		expect(byName.get('waiver')?.type).toBe('agreement');
		expect(byName.get('coc')?.type).toBe('agreement');
	});

	it('keeps today’s required fields', () => {
		const required = fields.filter((f) => f.required).map((f) => f.name);
		expect(required.sort()).toEqual(
			['coc', 'email', 'emergency_name', 'emergency_phone', 'name', 'support_amount', 'support_contingent', 'support_need', 'waiver'].sort()
		);
	});

	it('offers exactly today’s choices, keyed by today’s stored ids', () => {
		expect(byName.get('dietary')!.options).toEqual(dietaryOptions.map((o) => ({ label: o.label, value: o.id })));
		expect(byName.get('travel_mode')!.options).toEqual(travelModes.map((o) => ({ label: o.label, value: o.id })));
		expect(byName.get('support_need')!.options).toEqual(supportNeeds.map((o) => ({ label: o.label, value: o.id })));
		expect(byName.get('support_contingent')!.options!.map((o) => o.value)).toEqual(['yes', 'no']);
	});

	it('asks amount and contingency only when someone needs support, with today’s bounds', () => {
		for (const name of ['support_amount', 'support_contingent']) {
			expect(byName.get(name)!.condition).toEqual({ field: 'support_need', op: 'neq', value: 'none' });
		}
		expect(byName.get('support_amount')!.validation).toEqual({ min: 1, max: SUPPORT_MAX });
	});

	it('carries the agreement versions and texts from content.ts', () => {
		expect(byName.get('waiver')!.agreement!.version).toBe(waiver.version);
		expect(byName.get('coc')!.agreement).toEqual({
			title: codeOfConduct.title,
			body: codeOfConduct.body,
			version: codeOfConduct.version
		});
	});

	it('satisfies the plugin schema’s structural rules', () => {
		const seen = new Set<string>();
		for (const f of fields) {
			expect(f.name).toMatch(/^[a-z][a-z0-9_]{0,63}$/);
			expect(seen.has(f.name), `duplicate ${f.name}`).toBe(false);
			if (f.condition) expect(seen.has(f.condition.field), `${f.name} condition`).toBe(true);
			if (['select', 'radio', 'checkbox-group'].includes(f.type)) expect(f.options?.length).toBeGreaterThan(0);
			expect(f.label.trim().length).toBeGreaterThan(0);
			seen.add(f.name);
		}
		expect(def.slug).toMatch(/^[a-z0-9-]{1,64}$/);
		expect(def.settings.deadline).toBe(DEADLINE);
	});

	it('matches the committed seed file (run `node scripts/emdash/seed-form.ts` after changing content.ts)', () => {
		const committed = JSON.parse(readFileSync(SEED_PATH, 'utf8'));
		const wrangler = readFileSync('wrangler.jsonc', 'utf8');
		const deadline = /"REG_DEADLINE"\s*:\s*"([^"]+)"/.exec(wrangler)![1]!;
		expect(committed).toEqual(registrationFormDefinition(deadline));
	});
});
