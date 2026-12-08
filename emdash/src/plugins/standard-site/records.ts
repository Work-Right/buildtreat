/**
 * The records the site publishes, as pure functions: the standard.site
 * publication, one document per public update, and the Bluesky cross-post
 * that links each document. No I/O here (see `sync.ts`).
 *
 * Shapes follow what Bluesky's app and AppView read (see AGENTS.md):
 * - the document's `site` is the publication's at:// URI and `url + path` is
 *   the update's canonical URL exactly, or the AppView won't verify it;
 * - `textContent` gives the card its reading time; `description` and
 *   `coverImage` fill the card;
 * - the post's `external.associatedRefs` (from `getEmbedExternalView`) is
 *   what turns its link card into a standard.site card with likes and
 *   "View publication".
 */
import type { PortableTextBlock } from "emdash/client";
import { encodeTid } from "$lib/server/site/tid";
import { builderEntries } from "$lib/markdown/builders";
import { BUILDERS_BLOCK, bodyText, builderLines, type Body } from "../../lib/body";

export const PUBLICATION_NSID = "site.standard.publication";
export const DOCUMENT_NSID = "site.standard.document";
export const POST_NSID = "app.bsky.feed.post";

/** Max graphemes in a Bluesky post's text. */
const POST_MAX = 300;
/** Card description length (the app shows 2–4 lines). */
const DESCRIPTION_MAX = 300;
/** Plain text kept for reading time and search. */
const TEXT_MAX = 100_000;

export interface Blob {
	$type: "blob";
	ref: { $link: string };
	mimeType: string;
	size: number;
}

export interface StrongRef {
	uri: string;
	cid: string;
}

/** Publication key: a fixed TID (the project's start, 2026-08-04), clock 7. */
export const publicationRkey = (): string => encodeTid(BigInt(Date.UTC(2026, 7, 4)) * 1000n, 7);

const ULID_ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

/**
 * A document's key, derived from the EmDash entry id (a ULID): its
 * millisecond timestamp plus the **low** 20 bits of its random part (the
 * last four characters). The same entry always maps to the same key, so
 * every write is an idempotent putRecord and nothing about keys is stored.
 * The cross-post reuses it (keys are per collection), so a retried post
 * can't double up.
 *
 * Low bits, because monotonic ULIDs minted in one millisecond (a scripted
 * import) differ only by an increment at the end: the lowest 10 bits become
 * the TID's clock id and the next 10 the microseconds (mod 1000), so up to
 * 1000 × 1024 consecutive ids get distinct keys.
 */
export function entryRkey(entryId: string): string {
	const id = entryId.toUpperCase();
	if (!/^[0-9A-HJKMNP-TV-Z]{26}$/.test(id)) throw new Error(`not a ULID: ${entryId}`);
	let ms = 0n;
	for (const c of id.slice(0, 10)) ms = ms * 32n + BigInt(ULID_ALPHABET.indexOf(c));
	let low = 0;
	for (const c of id.slice(22)) low = low * 32 + ULID_ALPHABET.indexOf(c);
	return encodeTid(ms * 1000n + BigInt((low >> 10) % 1000), low & 1023);
}

export const recordUri = (did: string, collection: string, rkey: string): string => `at://${did}/${collection}/${rkey}`;
export const publicationUri = (did: string): string => recordUri(did, PUBLICATION_NSID, publicationRkey());
export const documentUri = (did: string, entryId: string): string => recordUri(did, DOCUMENT_NSID, entryRkey(entryId));

/** The update's page, by id (what the posts stream links to and the canonical). */
export const updatePath = (slug: string): string => `/updates/${encodeURIComponent(slug)}`;

const graphemes = (s: string): string[] => [...new Intl.Segmenter("en", { granularity: "grapheme" }).segment(s)].map((g) => g.segment);

/** Cut to `max` graphemes at a word boundary, with an ellipsis. */
export function clip(text: string, max: number): string {
	const flat = text.replace(/\s+/g, " ").trim();
	const g = graphemes(flat);
	if (g.length <= max) return flat;
	const cut = g.slice(0, max - 1).join("");
	const space = cut.lastIndexOf(" ");
	return `${(space > max * 0.6 ? cut.slice(0, space) : cut).trimEnd()}…`;
}

const blocksOf = (body: Body): PortableTextBlock[] => (Array.isArray(body) ? body : []);

/** The body as plain text: prose, then each builder as "Name (@handle): bio". */
export function plainText(body: Body): string {
	const prose = bodyText(body).trim();
	const people = blocksOf(body)
		.filter((b) => b._type === BUILDERS_BLOCK)
		.flatMap((b) => builderEntries(builderLines(b)))
		.map((e) => {
			const who = e.actor.startsWith("did:") ? e.actor : `@${e.actor}`;
			return [e.name ? `${e.name} (${who})` : who, e.bio].filter(Boolean).join(": ");
		});
	const text = [prose, ...people].filter(Boolean).join("\n");
	return text.length > TEXT_MAX ? `${text.slice(0, TEXT_MAX - 1)}…` : text;
}

/** The card description: the prose's opening, clipped. */
export const describe = (body: Body): string => clip(bodyText(body), DESCRIPTION_MAX);

/** The first image block's file path on this site (EmDash media), if any. */
export function firstImagePath(body: Body): string | null {
	for (const b of blocksOf(body)) {
		if (b._type !== "image") continue;
		const asset = (b.asset ?? {}) as { _ref?: unknown; url?: unknown };
		const key = typeof asset._ref === "string" ? asset._ref : null;
		if (typeof asset.url === "string" && /^\/_emdash\/api\/media\/file\/[A-Za-z0-9._-]+$/.test(asset.url)) return asset.url;
		if (key && /^[A-Za-z0-9._-]+$/.test(key)) return `/_emdash/api/media/file/${key}`;
	}
	return null;
}

const BSKY_POST_URL = /^https:\/\/bsky\.app\/profile\/[^/\s]+\/post\/[a-z0-9]+\/?$/i;
const BSKY_POST_URI = /^at:\/\/[^/\s]+\/app\.bsky\.feed\.post\/[a-z0-9]+$/i;

/**
 * An update that *is* a Bluesky post: its body is only a link to one post
 * (bsky.app or at://), nothing else. Those aren't cross-posted; re-posting
 * a post is noise. Still published as a document.
 */
export function isBlueskyPost(body: Body): boolean {
	const blocks = blocksOf(body);
	if (!blocks.length || blocks.some((b) => b._type !== "block")) return false;
	const text = bodyText(body).trim();
	return BSKY_POST_URL.test(text) || BSKY_POST_URI.test(text);
}

export interface PublicationInput {
	siteUrl: string;
	name: string;
	description: string;
	icon?: Blob;
}

/** Colors from DESIGN.md: dusk ground, white ink; the pill (white on ground) as the accent. */
const rgb = (hex: string) => ({
	$type: "site.standard.theme.color#rgb",
	r: Number.parseInt(hex.slice(1, 3), 16),
	g: Number.parseInt(hex.slice(3, 5), 16),
	b: Number.parseInt(hex.slice(5, 7), 16),
});

export function buildPublication(p: PublicationInput): Record<string, unknown> {
	return {
		$type: PUBLICATION_NSID,
		url: p.siteUrl,
		name: p.name,
		description: p.description,
		...(p.icon ? { icon: p.icon } : {}),
		basicTheme: {
			$type: "site.standard.theme.basic",
			background: rgb("#0b0908"),
			foreground: rgb("#ffffff"),
			accent: rgb("#ffffff"),
			accentForeground: rgb("#0b0908"),
		},
		preferences: { showInDiscover: true },
	};
}

export interface DocumentInput {
	did: string;
	/** The update's canonical path, `/updates/<slug>`: Bluesky checks `publication.url + path` against the page. */
	path: string;
	title: string;
	body: Body;
	publishedAt: string;
	updatedAt?: string;
	coverImage?: Blob;
	bskyPostRef?: StrongRef;
	/** Writers credited on the document (`site.standard.document#contributor`). */
	contributors?: Array<{ did: string; role?: string }>;
}

export function buildDocument(d: DocumentInput): Record<string, unknown> {
	const description = describe(d.body);
	const textContent = plainText(d.body);
	return {
		$type: DOCUMENT_NSID,
		site: publicationUri(d.did),
		path: d.path,
		title: d.title,
		...(description ? { description } : {}),
		...(textContent ? { textContent } : {}),
		...(d.coverImage ? { coverImage: d.coverImage } : {}),
		publishedAt: d.publishedAt,
		...(d.updatedAt && d.updatedAt !== d.publishedAt ? { updatedAt: d.updatedAt } : {}),
		...(d.bskyPostRef ? { bskyPostRef: d.bskyPostRef } : {}),
		...(d.contributors?.length ? { contributors: d.contributors } : {}),
	};
}

export interface PostInput {
	url: string;
	title: string;
	body: Body;
	createdAt: string;
	thumb?: Blob;
	/** Verified by the AppView (`getEmbedExternalView`); never unverified ones. */
	associatedRefs: StrongRef[];
}

/** The cross-post: the title as text, the update as a standard.site link card. */
export function buildPost(p: PostInput): Record<string, unknown> {
	return {
		$type: POST_NSID,
		text: clip(p.title, POST_MAX),
		createdAt: p.createdAt,
		langs: ["en"],
		embed: {
			$type: "app.bsky.embed.external",
			external: {
				uri: p.url,
				title: p.title,
				description: describe(p.body),
				...(p.thumb ? { thumb: p.thumb } : {}),
				associatedRefs: p.associatedRefs.map((r) => ({ $type: "com.atproto.repo.strongRef", uri: r.uri, cid: r.cid })),
			},
		},
	};
}
