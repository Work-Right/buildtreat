import { describe, expect, it } from 'vitest';
import { GET } from './+server';
import { publicationUri } from '$lib/server/site/standard-site';

const DID = 'did:plc:h3wpawnrlptr4534chevddo6';
const call = (env: Record<string, string>) => GET({ platform: { env } } as unknown as Parameters<typeof GET>[0]) as Response;

describe('GET /.well-known/site.standard.publication', () => {
	it('returns the publication AT-URI as plain text once configured', async () => {
		const res = call({ STANDARD_SITE_DID: DID, STANDARD_SITE_APP_PASSWORD: 'x' });
		expect(res.status).toBe(200);
		expect(res.headers.get('content-type')).toContain('text/plain');
		expect(await res.text()).toBe(publicationUri(DID));
	});

	it('404s until both the DID and the app password are set', () => {
		expect(call({ STANDARD_SITE_DID: DID }).status).toBe(404);
		expect(call({}).status).toBe(404);
	});
});
