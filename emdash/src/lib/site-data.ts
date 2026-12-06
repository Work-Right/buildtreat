/**
 * The retreat home's data on the EmDash site, in the shape the live site's
 * components take (`SiteData` from `src/lib/server/site/page.ts`).
 *
 * Today this covers the public viewer: public sections and updates from EmDash
 * content. Invite-only sections, photos and who's coming come from the
 * gathering plugin once the tier wiring lands (Plan 5b, Tasks 4 and 5a).
 * Mirrors `loadSite`: same markdown renderer (`html: false`), same preview
 * rules, same day labels and newest-first ordering.
 */
import { retreat, siteHome } from "$lib/content";
import { renderMarkdown } from "$lib/markdown/render";
import type { SiteData, SitePostView, SiteSectionView } from "$lib/server/site/page";
import { retreatToday } from "$lib/server/site/sections";
import { retreatPhase } from "$lib/site/phase";

/** A published `retreat_sections` entry, reduced to what the page needs. */
export interface PublicSection {
	id: string;
	title: string;
	body: string;
	order: number | null;
}

/** A published `updates` entry. `publishedAt` is EmDash's publish instant. */
export interface PublicUpdate {
	id: string;
	title: string;
	body: string;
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

function view(entry: { id: string; title: string; body: string }): SiteSectionView {
	return { id: entry.id, title: entry.title, html: renderMarkdown(entry.body), visibility: "public", photos: [] };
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
export function updatePosts(updates: PublicUpdate[]): SitePostView[] {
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
				update: view(u),
			};
		})
		.sort((a, b) => (a.sortKey < b.sortKey ? 1 : a.sortKey > b.sortKey ? -1 : 0));
}

export function publicSiteData(input: {
	sections: PublicSection[];
	updates: PublicUpdate[];
	origin: string;
	now?: Date;
}): SiteData {
	const sections = orderSections(input.sections);
	const first = sections.find((s) => s.body.trim());
	return {
		tier: "public",
		organizer: false,
		editor: false,
		phase: retreatPhase(retreatToday(input.now)),
		sections: sections.map(view),
		attendees: [],
		posts: updatePosts(input.updates),
		unavailable: false,
		preview: {
			title: retreat.name,
			description: (first ? plain(first.body) : siteHome.fallbackDescription).slice(0, 200),
			image: `${input.origin}/media/hero-landscape.png`,
		},
	};
}
