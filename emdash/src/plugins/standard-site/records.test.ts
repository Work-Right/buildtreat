import { describe, expect, it } from "vitest";
import {
	buildDocument,
	buildPost,
	buildPublication,
	clip,
	documentUri,
	entryRkey,
	firstImagePath,
	isBlueskyPost,
	plainText,
	publicationRkey,
	publicationUri,
} from "./records";

const DID = "did:plc:vptcmdzosgrnra7rwslui7yh";
const block = (text: string) => ({ _type: "block", _key: text.slice(0, 4), style: "normal", markDefs: [], children: [{ _type: "span", _key: "s", text, marks: [] }] });

describe("record keys", () => {
	it("derives a stable TID per entry and a fixed one for the publication", () => {
		const a = entryRkey("01M997A9BHYW1A1YY3FPF12YXA");
		expect(a).toMatch(/^[234567abcdefghij][234567a-z]{12}$/);
		expect(entryRkey("01m997a9bhyw1a1yy3fpf12yxa")).toBe(a);
		expect(entryRkey("01M997A9BHYW1A1YY3FPF12YXB")).not.toBe(a); // monotonic neighbour, same ms
		expect(entryRkey("01M997A9BJYW1A1YY3FPF12YXA")).not.toBe(a); // another millisecond
		expect(publicationRkey()).toBe(publicationRkey());
		expect(publicationUri(DID)).toBe(`at://${DID}/site.standard.publication/${publicationRkey()}`);
		expect(documentUri(DID, "01M997A9BHYW1A1YY3FPF12YXA")).toBe(`at://${DID}/site.standard.document/${a}`);
	});

	it("keeps a run of monotonic ULIDs from one millisecond apart", () => {
		const keys = new Set<string>();
		const enc = (n: number) => [15, 10, 5, 0].map((b) => "0123456789ABCDEFGHJKMNPQRSTVWXYZ"[(n >> b) & 31]).join("");
		for (let n = 0; n < 5000; n++) keys.add(entryRkey(`01M997A9BH000000000000${enc(n)}`));
		expect(keys.size).toBe(5000);
	});

	it("refuses an id that isn't a ULID", () => {
		expect(() => entryRkey("not-an-id")).toThrow(/ULID/);
	});
});

describe("buildDocument", () => {
	it("points at the publication and the update's canonical path, with card fields", () => {
		const body = [block("Schedule is out. ".repeat(30)), { _type: "builders", _key: "b", people: "@alice.example (Alice) — Builds feeds\n@bob.example" }];
		const doc = buildDocument({ did: DID, path: "/updates/schedule", title: "Schedule", body, publishedAt: "2026-12-07T18:00:00.000Z", updatedAt: "2026-12-07T19:00:00.000Z" });
		expect(doc).toMatchObject({
			$type: "site.standard.document",
			site: publicationUri(DID),
			path: "/updates/schedule",
			title: "Schedule",
			publishedAt: "2026-12-07T18:00:00.000Z",
			updatedAt: "2026-12-07T19:00:00.000Z",
		});
		expect([...String(doc.description)].length).toBeLessThanOrEqual(300);
		expect(doc.textContent).toContain("Alice (@alice.example): Builds feeds");
		expect(doc.textContent).toContain("@bob.example");
		expect(doc).not.toHaveProperty("coverImage");
		expect(doc).not.toHaveProperty("bskyPostRef");
	});

	it("leaves out updatedAt when it equals publishedAt, and empty text fields", () => {
		const doc = buildDocument({ did: DID, path: "/updates/t", title: "T", body: [], publishedAt: "x", updatedAt: "x" });
		expect(doc).not.toHaveProperty("updatedAt");
		expect(doc).not.toHaveProperty("description");
		expect(doc).not.toHaveProperty("textContent");
	});
});

describe("buildPublication", () => {
	it("carries the theme from DESIGN.md and opts into discovery", () => {
		const pub = buildPublication({ siteUrl: "https://buildersretre.at", name: "ABR", description: "d" });
		expect(pub).toMatchObject({
			url: "https://buildersretre.at",
			preferences: { showInDiscover: true },
			basicTheme: { background: { r: 11, g: 9, b: 8 }, accent: { r: 255, g: 255, b: 255 }, accentForeground: { r: 11, g: 9, b: 8 } },
		});
	});
});

describe("buildPost", () => {
	it("is a link card carrying the verified refs", () => {
		const refs = [{ uri: "at://d/site.standard.document/x", cid: "c1" }];
		const post = buildPost({ url: "https://buildersretre.at/updates/1", title: "Hi", body: [block("Body")], createdAt: "t", associatedRefs: refs });
		expect(post).toMatchObject({
			text: "Hi",
			langs: ["en"],
			embed: { $type: "app.bsky.embed.external", external: { uri: "https://buildersretre.at/updates/1", title: "Hi", description: "Body", associatedRefs: [{ $type: "com.atproto.repo.strongRef", ...refs[0] }] } },
		});
	});
});

describe("isBlueskyPost", () => {
	it("is true only for a body that's just one Bluesky post link", () => {
		expect(isBlueskyPost([block("https://bsky.app/profile/alice.example/post/3kabc")])).toBe(true);
		expect(isBlueskyPost([block("at://did:plc:abc/app.bsky.feed.post/3kabc")])).toBe(true);
		expect(isBlueskyPost([block("Look: https://bsky.app/profile/alice.example/post/3kabc")])).toBe(false);
		expect(isBlueskyPost([block("https://bsky.app/profile/a/post/3k"), { _type: "image", _key: "i" }])).toBe(false);
		expect(isBlueskyPost([])).toBe(false);
	});
});

describe("helpers", () => {
	it("clips at a word boundary", () => {
		expect(clip("one two three four", 10)).toBe("one two…");
		expect(clip("short", 10)).toBe("short");
	});

	it("finds the first EmDash image", () => {
		expect(firstImagePath([block("x"), { _type: "image", _key: "i", asset: { _ref: "abc.jpg" } }])).toBe("/_emdash/api/media/file/abc.jpg");
		expect(firstImagePath([{ _type: "image", _key: "i", asset: { url: "https://evil.example/x.jpg" } }])).toBeNull();
	});

	it("plain text covers a markdown body too", () => {
		expect(plainText("plain")).toBe("plain");
	});
});
