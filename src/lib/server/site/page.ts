import type { D1Database } from '@cloudflare/workers-types';
import { renderMarkdown } from '$lib/markdown/render';
import { retreat, siteHome } from '$lib/content';
import { retreatPhase, type RetreatPhase } from '$lib/site/phase';
import { isOrganizer } from '$lib/server/organizer/admin';
import { pageTier, viewerTier } from './tier';
import { listSections, listUpdates, retreatToday, visibleTo, type Section } from './sections';
import { photosFor, type Photo } from './photos';
import { hydrateAttendees, shownAttendees, type AttendeeView, type ProfileLoader } from './featured';
import type { BuilderProfiles } from '$lib/markdown/builders';
import { buildersToPlain } from '$lib/markdown/builders';
import { requestBuildersLoader, type BuildersLoader } from './builders';
import { hydrateBskyPosts, listBskyPostUris, type BskyPostView, type FetchLike, type KvLike } from './bsky-posts';

export interface SitePhotoView {
	id: string;
	alt: string;
	width: number;
	height: number;
	src: string;
}

export interface SiteSectionView {
	id: number;
	title: string;
	html: string;
	visibility: 'public' | 'invited';
	photos: SitePhotoView[];
}

interface PostBase {
	key: string;
	/**
	 * Newest-first ordering key, compared as a string: the Pacific calendar
	 * day, then updates ahead of Bluesky posts on that day, then the instant.
	 */
	sortKey: string;
	/** Machine date for <time datetime>. */
	datetime: string;
	dateLabel: string;
}

export type SitePostView = (PostBase & { kind: 'update'; update: SiteSectionView }) | (PostBase & { kind: 'bsky'; post: BskyPostView });

export interface SiteData {
	tier: 'public' | 'invited';
	/** True for organizers (ORGANIZER_DIDS) only. */
	organizer: boolean;
	/** Organizers and developers: the page shows "Edit retreat info". */
	editor: boolean;
	sections: SiteSectionView[];
	/** Who's coming: curated, still-confirmed registrants. Public at every tier. */
	attendees: AttendeeView[];
	/** Updates the viewer may see + Bluesky posts (public), newest first. */
	posts: SitePostView[];
	/** The section read failed: render hero + strip + a quiet "more soon". */
	unavailable: boolean;
	/** Link-preview tags, built from public content only. */
	preview: { title: string; description: string; image: string };
	/** Before / during / after the retreat (Pacific date): the hero's wording. */
	phase: RetreatPhase;
}

const plain = (markdown: string) =>
	buildersToPlain(markdown)
		.replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
		.replace(/[*_#>`]/g, '')
		.replace(/\s+/g, ' ')
		.trim();

function previewFrom(publicSections: Section[], origin: string): SiteData['preview'] {
	const first = publicSections.find((s) => s.body.trim());
	const description = (first ? plain(first.body) : siteHome.fallbackDescription).slice(0, 200);
	return { title: retreat.name, description, image: `${origin}/media/hero-landscape.png` };
}

/** `builders` = appview profiles for the body's builders blocks (see `./builders.ts`); missing → written cards. */
export function sectionView(s: Section, photos: Map<number, Photo[]>, builders: BuilderProfiles = {}): SiteSectionView {
	return {
		id: s.id,
		title: s.title,
		html: renderMarkdown(s.body, { profiles: builders }),
		visibility: s.visibility === 'public' ? 'public' : 'invited',
		photos: (photos.get(s.id) ?? [])
			.filter((p) => p.alt)
			.map((p) => ({ id: p.id, alt: p.alt, width: p.width, height: p.height, src: `/media/site/${p.id}` }))
	};
}

// Updates carry a calendar date (format it in UTC so it never shifts);
// Bluesky posts carry an instant (format it at the retreat, Pacific).
const dayLabel = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
const instantLabel = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'America/Los_Angeles' });

/** "Dec 4, 2026" for an update's calendar date. */
export const updateDayLabel = (day: string): string => dayLabel.format(new Date(`${day}T12:00:00Z`));

/** Who's coming never breaks the page: any failure renders no cards. */
async function loadAttendees(db: D1Database, profiles: ProfileLoader | undefined): Promise<AttendeeView[]> {
	try {
		return await hydrateAttendees(await shownAttendees(db), profiles);
	} catch (e) {
		console.error('who’s coming load failed', e);
		return [];
	}
}

/**
 * The stream never breaks the page: a failure renders no posts. Days are
 * retreat (Pacific) days — the same day the label shows — and an organizer
 * update leads any Bluesky post from its publish day.
 */
async function loadPosts(
	db: D1Database,
	tier: 'public' | 'invited',
	bsky: { fetch: FetchLike; kv?: KvLike } | undefined,
	loadBuilders: BuildersLoader
): Promise<SitePostView[]> {
	try {
		// The DB doesn't enforce publishedAt on updates; every write path sets it (validateSection, create), so this only narrows the type.
		const updates = visibleTo(await listUpdates(db), tier).filter((u): u is Section & { publishedAt: string } => u.publishedAt !== null);
		const [photos, builders] = await Promise.all([
			photosFor(
				db,
				updates.map((u) => u.id)
			),
			loadBuilders(updates.map((u) => u.body))
		]);
		const items: SitePostView[] = updates.map((u): SitePostView => {
			const day = u.publishedAt;
			return {
				kind: 'update',
				key: `u:${u.id}`,
				sortKey: `${day}|1|`,
				datetime: day,
				dateLabel: updateDayLabel(day),
				update: sectionView(u, photos, builders)
			};
		});
		if (bsky) {
			const uris = await listBskyPostUris(db);
			const views = await hydrateBskyPosts(uris, bsky);
			for (const uri of uris) {
				const post = views.get(uri);
				if (!post) continue;
				items.push({
					kind: 'bsky',
					key: `b:${uri}`,
					sortKey: `${retreatToday(new Date(post.createdAt))}|0|${post.createdAt}`,
					datetime: post.createdAt,
					dateLabel: instantLabel.format(new Date(post.createdAt)),
					post
				});
			}
		}
		return items.sort((a, b) => (a.sortKey < b.sortKey ? 1 : a.sortKey > b.sortKey ? -1 : 0));
	} catch (e) {
		console.error('posts stream load failed', e);
		return [];
	}
}

export async function loadSite(input: {
	db: D1Database | undefined;
	organizerDids: string | undefined;
	/** DEVELOPER_DIDS: the editor's content tier, never organizer data. */
	developerDids?: string;
	origin: string;
	who: { did: string; handle: string | null } | null;
	asParam: string | null;
	/** Public-appview profile loader for attendee cards; omitted → no cards (handles must be appview-verified). */
	profiles?: ProfileLoader;
	/** Fixed-host Bluesky fetcher + KV cache for the stream; omitted → updates only. */
	bsky?: { fetch: FetchLike; kv?: KvLike };
	/** Clock for the retreat phase; tests pin it. */
	now?: Date;
}): Promise<SiteData> {
	const actual = await viewerTier(input.db, input.organizerDids, input.who, input.developerDids);
	const tier = pageTier(actual, input.asParam);
	const editor = actual === 'organizer';
	const organizer = isOrganizer(input.organizerDids, input.who?.did ?? null);
	const phase = retreatPhase(retreatToday(input.now));
	const empty = { title: retreat.name, description: siteHome.fallbackDescription, image: `${input.origin}/media/hero-landscape.png` };
	if (!input.db) return { tier, organizer, editor, phase, sections: [], attendees: [], posts: [], unavailable: true, preview: empty };
	// Started now, awaited below: the appview calls overlap the section reads.
	const attendeesP = loadAttendees(input.db, input.profiles);
	// One builders loader for the request: sections and updates share lookups.
	const loadBuilders = requestBuildersLoader(input.bsky);
	const postsP = loadPosts(input.db, tier, input.bsky, loadBuilders);
	try {
		const all = await listSections(input.db);
		const shown = visibleTo(all, tier);
		const [photos, builders] = await Promise.all([
			photosFor(
				input.db,
				shown.map((s) => s.id)
			),
			loadBuilders(shown.map((s) => s.body))
		]);
		const [attendees, posts] = await Promise.all([attendeesP, postsP]);
		return {
			tier,
			organizer,
			editor,
			phase,
			attendees,
			posts,
			unavailable: false,
			preview: previewFrom(visibleTo(all, 'public'), input.origin),
			sections: shown.map((s) => sectionView(s, photos, builders))
		};
	} catch (e) {
		console.error('site sections load failed', e);
		return { tier, organizer, editor, phase, sections: [], attendees: await attendeesP, posts: await postsP, unavailable: true, preview: empty };
	}
}
