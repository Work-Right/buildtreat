import { describe, expect, it } from 'vitest';
import { encodeTid, isTid } from './tid';

describe('encodeTid', () => {
	it('writes 13 base32-sortable characters that pass the TID grammar', () => {
		const tid = encodeTid(1_733_270_400_000_000n, 0);
		expect(tid).toHaveLength(13);
		expect(isTid(tid)).toBe(true);
	});

	it('encodes zero as all "2"s and is deterministic', () => {
		expect(encodeTid(0n, 0)).toBe('2222222222222');
		expect(encodeTid(42n, 7)).toBe(encodeTid(42n, 7));
	});

	it('sorts lexically in timestamp order, then clock id', () => {
		const a = encodeTid(1_000_000n, 5);
		const b = encodeTid(1_000_001n, 0);
		const c = encodeTid(1_000_001n, 1);
		expect([c, a, b].sort()).toEqual([a, b, c]);
	});

	it('refuses out-of-range input', () => {
		expect(() => encodeTid(-1n, 0)).toThrow(RangeError);
		expect(() => encodeTid(1n << 53n, 0)).toThrow(RangeError);
		expect(() => encodeTid(0n, 1024)).toThrow(RangeError);
	});
});

describe('isTid', () => {
	it('rejects wrong length, alphabet, or a set top bit', () => {
		expect(isTid('222222222222')).toBe(false);
		expect(isTid('22222222222221')).toBe(false);
		expect(isTid('k222222222222')).toBe(false);
		expect(isTid('3lwafzkjqm25s')).toBe(true);
	});
});
