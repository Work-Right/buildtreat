import type { RequestHandler } from './$types';
import { publicationUri, publisherDid, standardSiteConfigured } from '$lib/server/site/standard-site';

/**
 * standard.site verification: the AT-URI of this site's publication record.
 * 404 until publishing is configured, so the domain never vouches for a
 * record that can't exist yet.
 */
export const GET: RequestHandler = ({ platform }) => {
	const env = platform?.env ?? {};
	const did = publisherDid(env);
	if (!did || !standardSiteConfigured(env)) return new Response('Not found', { status: 404 });
	return new Response(publicationUri(did), {
		headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'public, max-age=300' }
	});
};
