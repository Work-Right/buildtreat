import { describe, expect, it } from 'vitest';
import { GET } from './+server';

async function location(did: string | undefined): Promise<string | null> {
	try {
		await GET({ locals: { did } } as unknown as Parameters<typeof GET>[0]);
	} catch (e) {
		const r = e as { status?: number; location?: string };
		expect(r.status).toBe(303);
		return r.location ?? null;
	}
	throw new Error('expected a redirect');
}

describe('GET /attendee', () => {
	it('sends signed-out visitors to the home page with the sign-in sheet open', async () => {
		expect(await location(undefined)).toBe('/?signin');
	});

	it('sends signed-in visitors straight home', async () => {
		expect(await location('did:plc:inv')).toBe('/');
	});
});
