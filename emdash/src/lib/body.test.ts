import { describe, expect, it } from "vitest";
import type { PortableTextBlock } from "emdash/client";
import type { BuilderProfiles } from "$lib/markdown/builders";
import { actorsIn, bodyActors, bodyText, renderBody } from "./body";

const span = (text: string, marks: string[] = []) => ({ _type: "span", _key: Math.random().toString(36).slice(2), text, marks });
const para = (text: string, style = "normal"): PortableTextBlock => ({ _type: "block", style, markDefs: [], children: [span(text)] });
const builders = (people: string): PortableTextBlock => ({ _type: "builders", _key: "b1", people });

const DID = "did:plc:abcdefghijklmnopqrstuvwx";
const profiles: BuilderProfiles = {
	"alice.example": { did: DID, handle: "alice.example", displayName: "Alice", avatar: "https://cdn.bsky.app/img/a@jpeg", description: "Bluesky bio" },
};

describe("renderBody", () => {
	it("renders markdown bodies with the site's markdown renderer", () => {
		expect(renderBody("Hello **there**")).toBe("<p>Hello <strong>there</strong></p>\n");
	});

	it("renders rich text the same way markdown would: clamped headings, ledgers, escaped text", () => {
		const html = renderBody([
			para("Big title", "h1"),
			{ _type: "block", style: "normal", listItem: "bullet", level: 1, markDefs: [], children: [span("Check-in", ["strong"]), span(" — 4pm")] },
			para("1 < 2 and *not emphasis* <script>"),
		]);
		expect(html).toContain("<h2>Big title</h2>");
		expect(html).toContain('class="ledger-pair"');
		expect(html).toContain("1 &lt; 2 and *not emphasis* &lt;script&gt;");
		expect(html).not.toContain("<em>");
	});

	it("keeps link rules: rel on safe links, javascript: hrefs dropped", () => {
		const html = renderBody([
			{
				_type: "block",
				style: "normal",
				markDefs: [
					{ _key: "l1", _type: "link", href: "https://example.com" },
					{ _key: "l2", _type: "link", href: "javascript:alert(1)" },
					{ _key: "l3", _type: "link", href: "/\\evil.example" },
					{ _key: "l4", _type: "link", href: "/schedule" },
				],
				children: [span("ok", ["l1"]), span(" "), span("bad", ["l2"]), span(" "), span("away", ["l3"]), span(" "), span("here", ["l4"])],
			},
		]);
		expect(html).toContain('<a href="https://example.com" rel="noopener noreferrer">ok</a>');
		expect(html).not.toContain("javascript:");
		expect(html).toContain("</a> bad away ");
		expect(html).not.toContain("evil.example");
		expect(html).toContain('<a href="/schedule"');
	});

	it("keeps an href from ending the link early and starting new markdown", () => {
		const html = renderBody([
			{
				_type: "block",
				style: "normal",
				markDefs: [{ _key: "l1", _type: "link", href: "/x) [more](https://elsewhere.example" }],
				children: [span("hi", ["l1"])],
			},
		]);
		expect(html).toBe('<p><a href="/x%29%20%5Bmore%5D%28https://elsewhere.example" rel="noopener noreferrer">hi</a></p>\n');
	});

	it("renders a Builders block as cards between text, with profiles and bio fallback", () => {
		const html = renderBody([para("Meet them:"), builders("@alice.example\n@bob.example (Bob) — Runs things"), para("After.")], { profiles });
		const cards = html.indexOf('<ul class="builders"');
		expect(html.indexOf("Meet them:")).toBeLessThan(cards);
		expect(html.indexOf("After.")).toBeGreaterThan(cards);
		expect(html).toContain("Bluesky bio");
		expect(html).toContain('href="https://bsky.app/profile/alice.example"');
		expect(html).toContain("Runs things");
	});

	it("renders EmDash images as figures with escaped alt text; external, unsafe or unknown blocks are skipped", () => {
		const html = renderBody([
			{ _type: "image", _key: "i1", asset: { _ref: "01ABC.jpg" }, alt: 'A "view"', width: 800, height: 600, caption: "Sunset" },
			{ _type: "image", _key: "i2", asset: { url: "javascript:alert(1)" } },
			{ _type: "image", _key: "i3", asset: { url: "https://tracker.example/pixel.gif" } },
			{ _type: "image", _key: "i4", asset: { url: "/_emdash/api/media/file/../secret" } },
			{ _type: "htmlBlock", _key: "h1", html: "<script>alert(1)</script>" },
		]);
		expect(html).toBe(
			'<figure class="pt-image"><img src="/_emdash/api/media/file/01ABC.jpg" alt="A &quot;view&quot;" width="800" height="600" loading="lazy" decoding="async" referrerpolicy="no-referrer"><figcaption>Sunset</figcaption></figure>\n',
		);
	});

	it("renders nothing for an empty body", () => {
		expect(renderBody(null)).toBe("");
		expect(renderBody([])).toBe("");
	});
});

describe("bodyActors / actorsIn", () => {
	it("finds people in Builders blocks and in markdown builders fences, deduped across bodies", () => {
		expect(bodyActors([builders(`@Alice.Example\n${DID} — Bio`)])).toEqual(["alice.example", DID]);
		expect(bodyActors([{ _type: "code", _key: "c", language: "builders", code: "@carol.example" }])).toEqual(["carol.example"]);
		expect(actorsIn(["```builders\n@alice.example\n```", [builders("@alice.example\n@bob.example")], null])).toEqual(["alice.example", "bob.example"]);
	});
});

describe("bodyText", () => {
	it("is the prose of text blocks, without cards", () => {
		expect(bodyText([para("One"), builders("@alice.example"), para("Two")])).toBe("One\nTwo");
		expect(bodyText("markdown stays")).toBe("markdown stays");
	});
});
