# src/lib/markdown — section markdown

`render.ts` exports `renderMarkdown(src, { profiles?, preview? })` and
`builderActors(src)`: markdown-it configured for organizer-written retreat
sections. Client-importable (the console's live
preview) and used server-side to render `/`.

## Boundaries

- Safety comes from markdown-it defaults — `html: false` and its
  `validateLink`. Never enable `html`, never override `validateLink`.
- Images are disabled; section photos come from `site_photos`.
- Headings clamp to h2/h3. Bare links only for explicit `http(s)://`.
- Ledger list items (the `ledger_items` core rule): `- **Label** — value` gets `li.ledger-pair`, `- Label — aside` gets `li.ledger-aside`, both as `span.ledger-label` + `span.ledger-value`. It only moves tokens: label/value stay text or inline tokens, so escaping is untouched. Em dash with spaces only; anything else renders as a plain item. Styled by `lib/site/Prose.svelte`.
- **Broadcast emails do not use this.** `server/messaging/email-template.ts`
  keeps its own renderer, whose tests pin non-CommonMark behavior.
- **`builders` fences** (`builders.ts`): a fence whose info string is `builders` renders as people cards — one `@handle (Name) — bio` per line (name and bio optional; DIDs work too). Card data comes from `opts.profiles` (appview, filled server-side by `server/site/builders.ts`); no written bio → the Bluesky bio, cut to 200 chars. An unresolved person shows the typed handle **unlinked** with no avatar. Every string is escaped in `builders.ts`; avatars only from `https://cdn.bsky.app/`. Bad lines show only with `preview`. The EmDash site renders its editor's Builders block through `renderBuilders` too (`emdash/src/lib/body.ts`). The SvelteKit site doesn't load profiles for fences (it's the archive); cards there render as written.

## Verify

`pnpm test src/lib/markdown`.
