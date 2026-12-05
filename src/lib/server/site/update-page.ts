import type { D1Database } from '@cloudflare/workers-types';
import { retreat } from '$lib/content';
import { canSee, type ViewerTier } from './tier';
import { getSection } from './sections';
import { photosFor } from './photos';
import { loadBuildersFor } from './builders';
import type { FetchLike, KvLike } from './bsky-posts';
import { sectionView, updateDayLabel, type SiteSectionView } from './page';
import { documentUri, excerpt, isPublishable, plainText, publicationUri, publisherDid, updatePath, type StandardSiteEnv } from './standard-site';

/** Data for `/updates/[id]`: one update on its own page. */
export interface UpdatePageData {
	update: SiteSectionView;
	/** YYYY-MM-DD and its "Dec 4, 2026" label. */
	day: string;
	dayLabel: string;
	/** Absolute canonical URL (publication url + document path). */
	canonical: string;
	/** Link-preview tags: public updates only (an invited page stays unadvertised). */
	preview: { title: string; description: string; image: string } | null;
	/** standard.site tags; null unless the update is public and publishing is configured. */
	standardSite: { document: string; publication: string } | null;
}

/**
 * One update for a viewer, or null (→ 404) when it doesn't exist, isn't an
 * update, or the viewer's tier can't see it. Visibility goes through the
 * one rule in `tier.ts`; a hidden update is organizer-only, like on `/`.
 */
export async function loadUpdatePage(
	db: D1Database,
	id: number,
	tier: ViewerTier,
	origin: string,
	env: StandardSiteEnv,
	/** Fixed-host appview fetch for `builders` cards; omitted → written cards only. */
	bsky?: { fetch: FetchLike; kv?: KvLike }
): Promise<UpdatePageData | null> {
	const s = await getSection(db, id);
	if (!s || s.kind !== 'update' || s.publishedAt === null || !canSee(tier, s.visibility)) return null;
	const [photos, builders] = await Promise.all([photosFor(db, [s.id]), loadBuildersFor([s.body], bsky)]);
	const base = origin.replace(/\/+$/, '');
	const publishable = isPublishable(s);
	const did = publisherDid(env);
	const description = excerpt(plainText(s.body), 200);
	return {
		update: sectionView(s, photos, builders),
		day: s.publishedAt,
		dayLabel: updateDayLabel(s.publishedAt),
		canonical: `${base}${updatePath(s.id)}`,
		preview: publishable
			? { title: `${s.title} — ${retreat.name}`, description, image: `${base}/media/hero-landscape.png` }
			: null,
		standardSite:
			publishable && did && env.STANDARD_SITE_APP_PASSWORD
				? { document: documentUri(did, s.id), publication: publicationUri(did) }
				: null
	};
}
