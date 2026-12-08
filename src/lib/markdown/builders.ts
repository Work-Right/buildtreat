/**
 * The `builders` block: a fenced block in organizer markdown that renders as
 * a grid of people cards.
 *
 *     ```builders
 *     @alice.example — Builds the thing everyone uses.
 *     @bob.example (Bob Smith) — Runs Y.
 *     @carol.example
 *     did:plc:… — Bio for an account found by DID.
 *     ```
 *
 * One person per line: `@handle` or a DID, an optional `(Name)` that
 * replaces their Bluesky display name, and an optional ` — bio` (em dash,
 * en dash, `--` or ` - `). No bio → their Bluesky profile bio, cut short.
 * Avatar, display name and the shown handle come from the public appview
 * (`lib/server/site/builders.ts`), passed in as `profiles`.
 *
 * Pure and client-importable (the console preview renders it too). Every
 * string is escaped here; nothing in the block is ever markdown or HTML.
 */

export const BUILDERS_INFO = 'builders';
export const BIO_FALLBACK_MAX = 200;
const NAME_MAX = 64;
/** A written bio's cap: room for a long paragraph in a two-up card. */
export const BIO_MAX = 800;
const AVATAR_CDN = 'https://cdn.bsky.app/';

const HANDLE_RE = /^(?=.{1,253}$)[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+$/i;
const DID_RE = /^did:(?:plc:[a-z2-7]{24}|web:[a-z0-9](?:[a-z0-9.-]{0,251}[a-z0-9])?)$/;
// actor, optional "(Name)", optional separator + bio.
const LINE_RE = /^(@\S+|did:\S+?)(?:\s*\(([^()]*)\))?(?:\s+(?:—|–|--|-)\s*(.*))?$/;

/** Live profile data from the public appview (handle is appview-verified). */
export interface BuilderProfile {
	did: string;
	handle: string;
	displayName: string | null;
	avatar: string | null;
	description: string | null;
}

/** Keyed by `actorKey` — the DID, or the lowercased handle as written. */
export type BuilderProfiles = Record<string, BuilderProfile>;

export interface BuilderEntry {
	/** `did:…` or a lowercased handle (no `@`). */
	actor: string;
	name: string | null;
	bio: string | null;
}

export type BuilderLine = { ok: true; entry: BuilderEntry } | { ok: false; line: number; text: string };

export interface RenderOptions {
	profiles?: BuilderProfiles;
	/** Console preview: no profiles exist client-side, so say what fills in. */
	preview?: boolean;
}

const squash = (s: string) => s.replace(/\s+/g, ' ').trim();

/** `@Alice.Example` → `alice.example`; a DID as-is; anything else → null. */
export function actorKey(raw: string): string | null {
	if (raw.startsWith('did:')) return DID_RE.test(raw) ? raw : null;
	const handle = raw.startsWith('@') ? raw.slice(1) : raw;
	return HANDLE_RE.test(handle) && handle !== 'handle.invalid' ? handle.toLowerCase() : null;
}

/** Parse a block's lines; blank lines are skipped, bad ones reported. */
export function parseBuilders(content: string): BuilderLine[] {
	const out: BuilderLine[] = [];
	content.split(/\r\n?|\n/).forEach((rawLine, i) => {
		const text = rawLine.trim();
		if (!text) return;
		const m = LINE_RE.exec(text);
		const actor = m ? actorKey(m[1]) : null;
		if (!m || !actor) {
			out.push({ ok: false, line: i + 1, text });
			return;
		}
		const name = m[2] !== undefined ? squash(m[2]).slice(0, NAME_MAX) || null : null;
		const bio = m[3] !== undefined ? squash(m[3]).slice(0, BIO_MAX) || null : null;
		out.push({ ok: true, entry: { actor, name, bio } });
	});
	return out;
}

/** The people in a block (bad lines dropped). */
export const builderEntries = (content: string): BuilderEntry[] =>
	parseBuilders(content).flatMap((l) => (l.ok ? [l.entry] : []));

/** A Bluesky bio as one short plain line, cut at a word. */
export function shortBio(description: string | null | undefined, max = BIO_FALLBACK_MAX): string | null {
	if (!description) return null;
	const flat = squash(description);
	if (!flat) return null;
	if ([...flat].length <= max) return flat;
	const cut = [...flat].slice(0, max).join('');
	const space = cut.lastIndexOf(' ');
	return `${(space > max * 0.6 ? cut.slice(0, space) : cut).trimEnd()}…`;
}

const ESC: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ESC[c]);

function initials(label: string): string {
	return label
		.split(/[\s._-]+/)
		.filter(Boolean)
		.slice(0, 2)
		.map((w) => [...w][0] ?? '')
		.join('')
		.toUpperCase();
}

const safeAvatar = (u: string | null): string | null => (u && u.startsWith(AVATAR_CDN) && u.length <= 1024 ? u : null);

function card(entry: BuilderEntry, opts: RenderOptions): string {
	const p = opts.profiles?.[entry.actor];
	// Shown handle: the appview's verified one. Unresolved, it's only the
	// organizer's own text: shown unlinked, never as a verified identity.
	const handle = p?.handle ?? (entry.actor.startsWith('did:') ? null : entry.actor);
	const name = entry.name ?? p?.displayName ?? null;
	let bio = entry.bio ?? shortBio(p?.description);
	const bioIsPlaceholder = !bio && !entry.bio && opts.preview && !p;
	if (bioIsPlaceholder) bio = 'Their Bluesky bio shows here';
	const avatar = safeAvatar(p?.avatar ?? null);
	const profileUrl = p ? `https://bsky.app/profile/${p.handle}` : null;
	const label = name ?? (handle ? `@${handle}` : entry.actor);

	const ring = avatar
		? `<img src="${esc(avatar)}" alt="" width="96" height="96" loading="lazy" decoding="async" referrerpolicy="no-referrer">`
		: esc(initials(name ?? handle?.split('.')[0] ?? '?'));
	const link = (cls: string, text: string) =>
		profileUrl ? `<a class="${cls}" href="${esc(profileUrl)}" rel="noopener noreferrer">${esc(text)}</a>` : `<span class="${cls}">${esc(text)}</span>`;

	const parts = [`<span class="builder-ring" aria-hidden="true">${ring}</span>`];
	if (name) {
		parts.push(`<span class="builder-name">${esc(name)}</span>`);
		if (handle) parts.push(link('builder-handle', `@${handle}`));
	} else {
		// No name: the handle is the name (and the link), never twice.
		parts.push(link('builder-name builder-name-handle', label));
	}
	if (bio) parts.push(`<span class="builder-bio${bioIsPlaceholder ? ' builder-placeholder' : ''}">${esc(bio)}</span>`);
	return `<li class="builder">${parts.join('')}</li>`;
}

/** The block as HTML. Bad lines show only in the console preview. */
export function renderBuilders(content: string, opts: RenderOptions = {}): string {
	const items = parseBuilders(content).flatMap((l) => {
		if (l.ok) return [card(l.entry, opts)];
		if (!opts.preview) return [];
		return [
			`<li class="builder builder-error">Line ${l.line} isn’t a builder: “${esc(l.text)}”. Start it with @handle, then optionally (Name) and — bio.</li>`
		];
	});
	if (!items.length) return '';
	return `<ul class="builders" role="list">${items.join('')}</ul>\n`;
}

const FENCE_RE = /^ {0,3}(`{3,}|~{3,})[ \t]*builders[ \t]*\n([\s\S]*?)^ {0,3}\1[`~]*[ \t]*$/gm;

/**
 * Plain text for `builders` blocks (standard.site `textContent`, link
 * previews): `Name (@handle) — bio`, one per line. No profiles here, so a
 * person without a written name or bio is just their handle.
 */
export function buildersToPlain(markdown: string): string {
	return markdown.replace(/\r\n?/g, '\n').replace(FENCE_RE, (_all, _fence, body: string) =>
		builderEntries(body)
			.map((e) => {
				const who = e.actor.startsWith('did:') ? e.actor : `@${e.actor}`;
				const head = e.name ? `${e.name} (${who})` : who;
				return e.bio ? `${head} — ${e.bio}` : head;
			})
			.join('\n')
	);
}
