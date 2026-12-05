import { retreatDates } from '$lib/content';

/** Where the retreat is relative to today: decides the hero's wording. */
export type RetreatPhase = 'before' | 'during' | 'after';

/**
 * Pure: `today` is a Pacific calendar date (`YYYY-MM-DD`, from the server's
 * `retreatToday`). Arrival day through departure day inclusive is "during" —
 * people are still leaving on the last morning.
 */
export function retreatPhase(today: string): RetreatPhase {
	if (today < retreatDates.start) return 'before';
	if (today > retreatDates.end) return 'after';
	return 'during';
}
