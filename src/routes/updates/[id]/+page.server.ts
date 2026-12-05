import { error } from '@sveltejs/kit';
import type { PageServerLoad } from './$types';
import { viewerTier } from '$lib/server/site/tier';
import { verifiedHandle } from '$lib/server/site/verified-handle';
import { loadUpdatePage } from '$lib/server/site/update-page';
import { appviewFetch, kvLike } from '$lib/server/site/bsky-posts';

/**
 * /updates/[id] — one update on its own page: the canonical URL of its
 * standard.site document. Same visibility as the stream on `/` (invited
 * updates for invited builders, hidden ones for organizers); anything else
 * is a 404 indistinguishable from a missing id.
 */
export const load: PageServerLoad = async ({ params, locals, platform, url, setHeaders }) => {
	const id = Number(params.id);
	const db = platform?.env?.DB;
	if (!Number.isSafeInteger(id) || id <= 0 || !/^\d+$/.test(params.id)) error(404, { message: 'Not found' });
	if (!db) error(503, { message: 'Storage is not available right now' });
	// Appview-verified handle only (a PDS-claimed handle must not unlock invited content).
	const handle = locals.did ? await verifiedHandle(locals.did, platform.env.PROFILE_CACHE) : null;
	const tier = await viewerTier(db, platform.env.ORGANIZER_DIDS, locals.did ? { did: locals.did, handle } : null, platform.env.DEVELOPER_DIDS);
	const page = await loadUpdatePage(db, id, tier, platform.env.ORIGIN ?? url.origin, platform.env, {
		fetch: appviewFetch,
		kv: kvLike(platform.env.PROFILE_CACHE)
	});
	if (!page) error(404, { message: 'Not found' });
	// Varies by viewer (invited/hidden updates): never shared-cached.
	setHeaders({ 'cache-control': 'private, no-store' });
	return page;
};
