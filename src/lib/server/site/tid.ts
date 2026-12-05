/**
 * ATProto TIDs (timestamp identifiers): 64 bits — a zero top bit, 53 bits of
 * microseconds since the Unix epoch, 10 bits of clock id — written as 13
 * characters of base32-sortable. Record keys for `key: "tid"` lexicons must
 * be TIDs.
 *
 * Here they're *deterministic*: the same input always yields the same key,
 * so publishing is an idempotent `putRecord` and the site never has to store
 * which rkey it used.
 */

const ALPHABET = '234567abcdefghijklmnopqrstuvwxyz';
const MAX_MICROS = (1n << 53n) - 1n;

export function encodeTid(micros: bigint, clockId: number): string {
	if (micros < 0n || micros > MAX_MICROS) throw new RangeError('TID timestamp out of range');
	if (!Number.isInteger(clockId) || clockId < 0 || clockId > 1023) throw new RangeError('TID clock id out of range');
	let n = (micros << 10n) | BigInt(clockId);
	let out = '';
	for (let i = 0; i < 13; i++) {
		out = ALPHABET[Number(n & 31n)] + out;
		n >>= 5n;
	}
	return out;
}

/** Valid TID syntax (first char limited so the top bit is zero). */
export function isTid(value: string): boolean {
	return /^[234567abcdefghij][234567abcdefghijklmnopqrstuvwxyz]{12}$/.test(value);
}
