/**
 * The retreat home's data on the EmDash site, in the shape the live site's
 * components take (`SiteData` from `src/lib/server/site/page.ts`).
 *
 * Public sections and updates are EmDash content (`publicSiteData`).
 * Invite-only sections, updates and photos come from the gathering plugin's
 * `sections` route, and who's coming from its public `attendees` route
 * (`withGathering`). Mirrors `loadSite`: same markdown renderer
 * (`html: false`, via `body.ts` for rich text), same preview rules, same day
 * labels and newest-first ordering. Builder cards take appview `profiles`
 * (loaded once per page for every body's people).
 */
import { retreat, siteHome } from "$lib/content";
import type { BuilderProfiles } from "$lib/markdown/builders";
import { renderMarkdown } from "$lib/markdown/render";
import type { SiteData, SitePhotoView, SitePostView, SiteSectionView } from "$lib/server/site/page";
import type { AttendeeView } from "$lib/server/site/featured";
import { retreatToday } from "$lib/server/site/sections";
import { retreatPhase } from "$lib/site/phase";
import { type Body, bodyText, renderBody } from "./body";

/** A published `retreat_sections` entry, reduced to what the page needs. */
export interface PublicSection {
	id: string;
	title: string;
	body: Body;
	order: number | null;
}

/** A published `updates` entry. `publishedAt` is EmDash's publish instant. */
export interface PublicUpdate {
	id: string;
	title: string;
	body: Body;
	publishedAt: Date | null;
}

const plain = (markdown: string) =>
	markdown
		.replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
		.replace(/[*_#>`]/g, "")
		.replace(/\s+/g, " ")
		.trim();

// Updates carry a calendar day; format it in UTC so it never shifts (as loadSite does).
const dayLabel = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });

function view(entry: { id: string; title: string; body: Body }, profiles?: BuilderProfiles): SiteSectionView {
	return { id: entry.id, title: entry.title, html: renderBody(entry.body, { profiles }), visibility: "public", photos: [] };
}

/** Page order: `order` ascending (unset last), then title, so the layout is stable. */
export function orderSections(sections: PublicSection[]): PublicSection[] {
	return [...sections].sort((a, b) => {
		const ao = a.order ?? Number.POSITIVE_INFINITY;
		const bo = b.order ?? Number.POSITIVE_INFINITY;
		return ao !== bo ? ao - bo : a.title.localeCompare(b.title);
	});
}

/** Updates as stream items, newest Pacific day first (an update's day is its retreat-local publish day). */
export function updatePosts(updates: PublicUpdate[], profiles?: BuilderProfiles): SitePostView[] {
	return updates
		.filter((u): u is PublicUpdate & { publishedAt: Date } => u.publishedAt !== null)
		.map((u): SitePostView => {
			const day = retreatToday(u.publishedAt);
			return {
				kind: "update",
				key: `u:${u.id}`,
				sortKey: `${day}|1|${u.publishedAt.toISOString()}`,
				datetime: day,
				dateLabel: dayLabel.format(new Date(`${day}T12:00:00Z`)),
				update: view(u, profiles),
			};
		})
		.sort((a, b) => (a.sortKey < b.sortKey ? 1 : a.sortKey > b.sortKey ? -1 : 0));
}

export function publicSiteData(input: {
	sections: PublicSection[];
	updates: PublicUpdate[];
	origin: string;
	now?: Date;
	profiles?: BuilderProfiles;
}): SiteData {
	const sections = orderSections(input.sections);
	const first = sections.find((s) => bodyText(s.body).trim());
	return {
		tier: "public",
		organizer: false,
		editor: false,
		phase: retreatPhase(retreatToday(input.now)),
		sections: sections.map((s) => view(s, input.profiles)),
		attendees: [],
		posts: updatePosts(input.updates, input.profiles),
		unavailable: false,
		preview: {
			title: retreat.name,
			description: (first ? plain(bodyText(first.body)) : siteHome.fallbackDescription).slice(0, 200),
			image: `${input.origin}/media/hero-landscape.png`,
		},
	};
}

/** The plugin's `sections` response (routes/site.ts `sections`). */
export interface GatheringSections {
	tier: "public" | "invited";
	sections: GatheringSection[];
	updates: GatheringSection[];
}

export interface GatheringSection {
	id: string;
	title: string;
	body: string;
	kind: "section" | "update";
	/** A calendar day (`YYYY-MM-DD`) on updates. */
	publishedAt: string | null;
	photos?: Array<{ id: string; alt: string; width: number; height: number; contentType: string }>;
}

/** The plugin's `attendees` entry. A handle can be null when the appview had no verified one. */
export interface GatheringAttendee {
	did: string;
	handle: string | null;
	displayName: string | null;
	avatar: string | null;
	blurb: string;
}

/**
 * The plugin's sections, shown as invite-only. The plugin holds the invited
 * and hidden content (public content is EmDash's), and its route only returns
 * what the viewer's tier may see. Photos without alt text stay off the page,
 * as on the live site; each one loads through the site's proxy.
 */
function invitedView(s: GatheringSection, profiles?: BuilderProfiles): SiteSectionView {
	const photos: SitePhotoView[] = (s.photos ?? [])
		.filter((p) => p.alt)
		.map((p) => ({ id: p.id, alt: p.alt, width: p.width, height: p.height, src: `/media/site/${p.id}` }));
	return { id: s.id, title: s.title, html: renderMarkdown(s.body, { profiles }), visibility: "invited", photos };
}

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

const newestFirst = (a: SitePostView, b: SitePostView) => (a.sortKey < b.sortKey ? 1 : a.sortKey > b.sortKey ? -1 : 0);

/** An invited update as a stream item; null without a valid publish day. */
export function invitedPost(u: GatheringSection, profiles?: BuilderProfiles): SitePostView | null {
	if (u.publishedAt === null || !DAY_RE.test(u.publishedAt)) return null;
	return {
		kind: "update",
		key: `g:${u.id}`,
		// "|2|" sorts ahead of an EmDash update ("|1|<instant>") on the same day.
		sortKey: `${u.publishedAt}|2|`,
		datetime: u.publishedAt,
		dateLabel: dayLabel.format(new Date(`${u.publishedAt}T12:00:00Z`)),
		update: invitedView(u, profiles),
	};
}

/** Cards need a verified handle (as `AttendeeView` does); entries without one are skipped. */
export function attendeeViews(attendees: GatheringAttendee[]): AttendeeView[] {
	return attendees
		.filter((a): a is GatheringAttendee & { handle: string } => typeof a.handle === "string" && a.handle !== "")
		.map((a) => ({ did: a.did, handle: a.handle, displayName: a.displayName, avatar: a.avatar, blurb: a.blurb }));
}

/**
 * Add the plugin's part to the public page data. Invite-only sections follow
 * the public ones (two stores can't share one order); an invited update
 * leads an EmDash update from the same day, as the live site's updates do.
 * A null `gathering` (anonymous viewer, or the plugin couldn't answer) adds
 * no sections.
 */
export function withGathering(
	site: SiteData,
	input: { gathering: GatheringSections | null; attendees: GatheringAttendee[]; profiles?: BuilderProfiles },
): SiteData {
	const attendees = attendeeViews(input.attendees);
	const g = input.gathering;
	if (!g || g.tier !== "invited") return { ...site, attendees };
	const updates = g.updates.map((u) => invitedPost(u, input.profiles)).filter((p): p is SitePostView => p !== null);
	return {
		...site,
		tier: "invited",
		sections: [...site.sections, ...g.sections.map((s) => invitedView(s, input.profiles))],
		posts: [...site.posts, ...updates].sort(newestFirst),
		attendees,
	};
}
