import { describe, expect, it } from "vitest";

import { retreat, siteHome } from "$lib/content";

import { type GatheringSections, attendeeViews, orderSections, publicSiteData, updatePosts, withGathering } from "./site-data";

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

	it("renders rich-text bodies, with builder cards from the page's profiles, and previews their prose", () => {
		const para = (text: string) => ({ _type: "block", style: "normal", markDefs: [], children: [{ _type: "span", _key: "k", text, marks: [] }] });
		const data = publicSiteData({
			sections: [{ id: "s1", title: "Who", body: [para("Meet the builders."), { _type: "builders", _key: "b", people: "@alice.example" }], order: 1 }],
			updates: [{ id: "u1", title: "News", body: [{ _type: "builders", _key: "b", people: "@alice.example — Written bio" }], publishedAt: new Date("2026-11-10T20:00:00Z") }],
			origin: "https://example.test",
			now: NOW,
			profiles: {
				"alice.example": { did: "did:plc:abcdefghijklmnopqrstuvwx", handle: "alice.example", displayName: "Alice", avatar: null, description: "From Bluesky" },
			},
		});
		expect(data.sections[0]!.html).toContain("<p>Meet the builders.</p>");
		expect(data.sections[0]!.html).toContain("From Bluesky");
		expect(data.posts[0]!.kind === "update" && data.posts[0]!.update.html).toContain("Written bio");
		expect(data.preview.description).toBe("Meet the builders.");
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

describe("withGathering builders", () => {
	it("fills builder cards in the plugin's markdown sections from the page's profiles", () => {
		const site = withGathering(publicSiteData({ sections: [], updates: [], origin: "o", now: NOW }), {
			gathering: {
				tier: "invited",
				sections: [{ id: "g1", title: "Who", body: "```builders\n@alice.example\n```", kind: "section", publishedAt: null }],
				updates: [],
			},
			attendees: [],
			profiles: { "alice.example": { did: "did:plc:abcdefghijklmnopqrstuvwx", handle: "alice.example", displayName: "Alice", avatar: null, description: "Bio" } },
		});
		expect(site.sections[0]!.html).toContain('<span class="builder-name">Alice</span>');
	});
});

describe("withGathering", () => {
	const base = () =>
		publicSiteData({
			sections: [{ id: "p1", title: "Why", body: "Public", order: 1 }],
			updates: [{ id: "e1", title: "Public news", body: "x", publishedAt: new Date("2026-11-10T20:00:00Z") }],
			origin: "https://example.test",
			now: NOW,
		});
	const PHOTO = "0b5f3c1e-2d4a-4b8c-9e7f-1a2b3c4d5e6f";
	const invited: GatheringSections = {
		tier: "invited",
		sections: [
			{
				id: "g1",
				title: "Getting there",
				body: "Fly into **PSP**",
				kind: "section",
				publishedAt: null,
				photos: [
					{ id: PHOTO, alt: "The pool", width: 800, height: 600, contentType: "image/jpeg" },
					{ id: "no-alt", alt: "", width: 1, height: 1, contentType: "image/jpeg" },
				],
			},
		],
		updates: [
			{ id: "gu1", title: "Room list", body: "y", kind: "update", publishedAt: "2026-11-10" },
			{ id: "gu2", title: "Later", body: "z", kind: "update", publishedAt: "2026-11-15" },
			{ id: "bad", title: "No date", body: "z", kind: "update", publishedAt: null },
		],
	};

	it("adds invite-only sections after the public ones, photos through the proxy", () => {
		const data = withGathering(base(), { gathering: invited, attendees: [] });
		expect(data.tier).toBe("invited");
		expect(data.sections.map((s) => [s.id, s.visibility])).toEqual([
			["p1", "public"],
			["g1", "invited"],
		]);
		expect(data.sections[1]!.html).toContain("<strong>PSP</strong>");
		expect(data.sections[1]!.photos).toEqual([{ id: PHOTO, alt: "The pool", width: 800, height: 600, src: `/media/site/${PHOTO}` }]);
	});

	it("merges invited updates newest first, ahead of an EmDash update from the same day", () => {
		const data = withGathering(base(), { gathering: invited, attendees: [] });
		expect(data.posts.map((p) => p.key)).toEqual(["g:gu2", "g:gu1", "u:e1"]);
		const first = data.posts[0]!;
		expect(first.kind === "update" && first.update.visibility).toBe("invited");
		expect(first.dateLabel).toBe("Nov 15, 2026");
	});

	it("adds nothing invite-only for a public tier or no answer, but keeps who's coming", () => {
		const attendees = [{ did: "did:plc:a", handle: "a.test", displayName: "A", avatar: null, blurb: "" }];
		for (const gathering of [null, { tier: "public" as const, sections: [], updates: [] }]) {
			const data = withGathering(base(), { gathering, attendees });
			expect(data.tier).toBe("public");
			expect(data.sections.map((s) => s.id)).toEqual(["p1"]);
			expect(data.posts.map((p) => p.key)).toEqual(["u:e1"]);
			expect(data.attendees.map((a) => a.handle)).toEqual(["a.test"]);
		}
	});
});

describe("attendeeViews", () => {
	it("skips attendees without a verified handle", () => {
		expect(
			attendeeViews([
				{ did: "did:plc:a", handle: "a.test", displayName: null, avatar: null, blurb: "hi" },
				{ did: "did:plc:b", handle: null, displayName: "B", avatar: null, blurb: "" },
			]),
		).toEqual([{ did: "did:plc:a", handle: "a.test", displayName: null, avatar: null, blurb: "hi" }]);
	});
});
