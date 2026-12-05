import { describe, expect, it } from 'vitest';
import { retreatDates } from '$lib/content';
import { retreatPhase } from './phase';

describe('retreatPhase', () => {
	it('is before until arrival day', () => {
		expect(retreatPhase('2026-12-03')).toBe('before');
		expect(retreatPhase('2026-08-25')).toBe('before');
	});

	it('is during from arrival through departure day, inclusive', () => {
		expect(retreatPhase(retreatDates.start)).toBe('during');
		expect(retreatPhase('2026-12-05')).toBe('during');
		expect(retreatPhase(retreatDates.end)).toBe('during');
	});

	it('is after once departure day has passed', () => {
		expect(retreatPhase('2026-12-08')).toBe('after');
		expect(retreatPhase('2027-01-01')).toBe('after');
	});
});
