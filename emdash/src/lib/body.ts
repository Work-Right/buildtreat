/**
 * Entry bodies on the EmDash site. A body is either
 * - Portable Text from EmDash's rich-text editor (`retreat_sections` and
 *   `updates`), or
 * - markdown: the gathering plugin's invite-only content, and any EmDash
 *   entry saved before the collections moved to rich text.
 *
 * Both render through the live site's markdown renderer, so the page looks
 * the same whichever editor wrote it: headings clamped to h2/h3, ledger list
 * items, `rel` on links, raw HTML escaped. Runs of text blocks go through
 * EmDash's `portableTextToMarkdown`, which escapes markdown typed as text.
 * Blocks markdown can't carry render here:
 * - `builders` (the Builders block from `plugins/builders.ts`) → people cards;
 * - `image` (EmDash media) → a figure.
 * Anything else (embeds, HTML blocks, tables…) is left off the page.
 */
import { portableTextToMarkdown, type PortableTextBlock } from "emdash/client";
import { builderEntries, renderBuilders, type BuilderProfiles } from "$lib/markdown/builders";
import { builderActors, renderMarkdown } from "$lib/markdown/render";

export const BUILDERS_BLOCK = "builders";

export type Body = string | PortableTextBlock[] | null | undefined;

export interface BodyOptions {
	/** Appview profiles for builder cards, keyed by actor (`loadBuilderProfiles`). */
	profiles?: BuilderProfiles;
}

const MEDIA_PREFIX = "/_emdash/api/media/file/";
const SAFE_KEY = /^[A-Za-z0-9._-]+$/;
const ESC: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ESC[c] ?? c);

const isBlock = (v: unknown): v is PortableTextBlock =>
	typeof v === "object" && v !== null && typeof (v as { _type?: unknown })._type === "string";

/** The blocks of a rich-text body; null for markdown or nothing. */
function blocksOf(body: Body): PortableTextBlock[] | null {
	return Array.isArray(body) ? body.filter(isBlock) : null;
}

/** A Builders block's lines (`@handle (Name) — bio`, one per line). */
export function builderLines(block: PortableTextBlock): string {
	return typeof block.people === "string" ? block.people : "";
}

/**
 * A code block tagged `builders`: a markdown builders fence carried into rich
 * text. It renders as cards (through the markdown renderer), so its people
 * count as actors too.
 */
const isBuildersCode = (block: PortableTextBlock): boolean =>
	block._type === "code" && block.language === BUILDERS_BLOCK && typeof block.code === "string";

/**
 * EmDash media only: a same-site file route with a safe storage key. No
 * external URLs, so a page never makes visitors' browsers call a third party.
 */
function imageSrc(block: PortableTextBlock): string | null {
	const asset = (block.asset ?? {}) as { _ref?: unknown; url?: unknown };
	if (typeof asset.url === "string" && asset.url.startsWith(MEDIA_PREFIX) && SAFE_KEY.test(asset.url.slice(MEDIA_PREFIX.length))) return asset.url;
	if (typeof asset._ref === "string" && SAFE_KEY.test(asset._ref)) return `${MEDIA_PREFIX}${asset._ref}`;
	return null;
}

function renderImage(block: PortableTextBlock): string {
	const src = imageSrc(block);
	if (!src) return "";
	const alt = typeof block.alt === "string" ? block.alt : "";
	const dim = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v > 0 ? Math.round(v) : null);
	const w = dim(block.width);
	const h = dim(block.height);
	const size = w && h ? ` width="${w}" height="${h}"` : "";
	const caption = typeof block.caption === "string" && block.caption.trim() ? `<figcaption>${esc(block.caption.trim())}</figcaption>` : "";
	return `<figure class="pt-image"><img src="${esc(src)}" alt="${esc(alt)}"${size} loading="lazy" decoding="async" referrerpolicy="no-referrer">${caption}</figure>\n`;
}

/**
 * Hrefs a page may link to: web, mail, and same-site paths. A path can't start
 * `//` or `/\`: browsers read both as another host.
 */
const SAFE_HREF = /^(https?:\/\/|mailto:|\/(?![\/\\])|#)/i;

/** Percent-encode the characters that would end a markdown link target. */
const encodeHref = (href: string): string =>
	href.replace(/[\s()<>\\[\]]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase().padStart(2, "0")}`);

/**
 * Drop link marks whose href isn't safe, so the words stay but no link (and
 * no raw `[text](href)`) reaches the page. markdown-it would refuse the link
 * anyway; this keeps the text clean.
 */
function withSafeLinks(block: PortableTextBlock): PortableTextBlock {
	const defs = Array.isArray(block.markDefs) ? block.markDefs : [];
	const unsafe = new Set(defs.filter((d) => d._type === "link" && !SAFE_HREF.test(String(d.href ?? "").trim())).map((d) => d._key));
	// `portableTextToMarkdown` writes hrefs as-is, so `)`, spaces or `<>` could
	// end the link early and start new markdown. Percent-encode them first.
	const kept = defs
		.filter((d) => !unsafe.has(d._key))
		.map((d) => (d._type === "link" && typeof d.href === "string" ? { ...d, href: encodeHref(d.href.trim()) } : d));
	if (!unsafe.size && kept.every((d, i) => d.href === defs[i].href)) return block;
	return {
		...block,
		markDefs: kept,
		children: (block.children ?? []).map((c) => (Array.isArray(c.marks) ? { ...c, marks: c.marks.filter((m) => !unsafe.has(m)) } : c)),
	};
}

/** A body as page HTML (see the module comment). */
export function renderBody(body: Body, opts: BodyOptions = {}): string {
	if (typeof body === "string") return renderMarkdown(body, opts);
	const blocks = blocksOf(body);
	if (!blocks) return "";
	let html = "";
	let run: PortableTextBlock[] = [];
	const flush = () => {
		if (run.length) html += renderMarkdown(portableTextToMarkdown(run), opts);
		run = [];
	};
	for (const block of blocks) {
		if (block._type === "block" || block._type === "code") {
			run.push(block._type === "block" ? withSafeLinks(block) : block);
			continue;
		}
		flush();
		if (block._type === BUILDERS_BLOCK) html += renderBuilders(builderLines(block), opts);
		else if (block._type === "image") html += renderImage(block);
	}
	flush();
	return html;
}

/** Every person (DID or lowercased handle) a body's builder cards name. */
export function bodyActors(body: Body): string[] {
	if (typeof body === "string") return builderActors(body);
	const out = new Set<string>();
	for (const block of blocksOf(body) ?? []) {
		const lines = block._type === BUILDERS_BLOCK ? builderLines(block) : isBuildersCode(block) ? String(block.code) : "";
		for (const e of builderEntries(lines)) out.add(e.actor);
	}
	return [...out];
}

/** The actors across many bodies, deduped (one profile lookup per page). */
export const actorsIn = (bodies: Body[]): string[] => [...new Set(bodies.flatMap(bodyActors))];

/** A body's prose as plain text, for link previews (builder cards and images left out). */
export function bodyText(body: Body): string {
	if (typeof body === "string") return body;
	return (blocksOf(body) ?? [])
		.filter((b) => b._type === "block")
		.map((b) => (Array.isArray(b.children) ? b.children.map((c) => (typeof c.text === "string" ? c.text : "")).join("") : ""))
		.join("\n");
}
