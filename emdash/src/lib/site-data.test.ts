import { describe, expect, it } from "vitest";

import { retreat, siteHome } from "$lib/content";

import { orderSections, publicSiteData, updatePosts } from "./site-data";

const NOW = new Date("2026-11-20T18:00:00Z");

describe("publicSiteData", () => {
	it("renders public sections with the live site's markdown renderer, html off", () => {
		const data = publicSiteData({
			sections: [{ id: "s1", title: "Why", body: "Some **bold** <script>x</script>", order: 1 }],
			updates: [],
			origin: "https://example.test",
			now: NOW,
		});
		expect(data.tier).toBe("public");
		expect(data.organizer).toBe(false);
		expect(data.editor).toBe(false);
		expect(data.unavailable).toBe(false);
		expect(data.attendees).toEqual([]);
		expect(data.sections).toHaveLength(1);
		expect(data.sections[0]).toMatchObject({ id: "s1", title: "Why", visibility: "public", photos: [] });
		expect(data.sections[0]!.html).toContain("<strong>bold</strong>");
		expect(data.sections[0]!.html).not.toContain("<script>");
	});

	it("builds the link preview from the first public section with text, else the fallback", () => {
		const withText = publicSiteData({
			sections: [
				{ id: "a", title: "Empty", body: "  ", order: 1 },
				{ id: "b", title: "Story", body: "A [linked](https://x.test) *story*.", order: 2 },
			],
			updates: [],
			origin: "https://example.test",
			now: NOW,
		});
		expect(withText.preview).toEqual({
			title: retreat.name,
			description: "A linked story.",
			image: "https://example.test/media/hero-landscape.png",
		});
		const none = publicSiteData({ sections: [], updates: [], origin: "https://example.test", now: NOW });
		expect(none.preview.description).toBe(siteHome.fallbackDescription.slice(0, 200));
	});

	it("puts the hero in the right retreat phase", () => {
		const at = (iso: string) => publicSiteData({ sections: [], updates: [], origin: "o", now: new Date(iso) }).phase;
		expect(at("2026-11-20T18:00:00Z")).toBe("before");
		expect(at("2026-12-05T18:00:00Z")).toBe("during");
		expect(at("2026-12-20T18:00:00Z")).toBe("after");
	});
});

describe("orderSections", () => {
	it("orders by `order`, unset last, then title", () => {
		const out = orderSections([
			{ id: "c", title: "C", body: "", order: null },
			{ id: "b", title: "B", body: "", order: 2 },
			{ id: "a2", title: "Z", body: "", order: 1 },
			{ id: "a1", title: "A", body: "", order: 1 },
		]);
		expect(out.map((s) => s.id)).toEqual(["a1", "a2", "b", "c"]);
	});
});

describe("updatePosts", () => {
	it("dates updates by Pacific publish day, newest first, skipping unpublished", () => {
		const posts = updatePosts([
			// 2026-12-05 03:00 UTC is still Dec 4 in Pacific time.
			{ id: "late", title: "Late", body: "x", publishedAt: new Date("2026-12-05T03:00:00Z") },
			{ id: "early", title: "Early", body: "x", publishedAt: new Date("2026-12-01T18:00:00Z") },
			{ id: "draft", title: "Draft", body: "x", publishedAt: null },
		]);
		expect(posts.map((p) => p.key)).toEqual(["u:late", "u:early"]);
		expect(posts[0]).toMatchObject({ kind: "update", datetime: "2026-12-04", dateLabel: "Dec 4, 2026" });
		expect(posts[0]!.kind === "update" && posts[0]!.update.id).toBe("late");
	});
});
