# standard-site — updates to the Atmosphere

A site-local EmDash native plugin (registered in `emdash/astro.config.mjs`,
config in `config.ts`). Every public update is published from the site's own
account, **@buildersretre.at** (`STANDARD_SITE.did`, PDS `blacksky.app`), as:

- one `site.standard.publication` for the site (fixed rkey, `publicationRkey()`);
- one `site.standard.document` per published update;
- one `app.bsky.feed.post` cross-post per update, **unless the update is
  itself a Bluesky post** (`isBlueskyPost`: the body is nothing but one
  bsky.app post URL or `at://…/app.bsky.feed.post/…` URI).

Modeled on EmDash's official `@emdash-cms/plugin-atproto` (MIT), which we
don't use: it writes plain link cards (no `associatedRefs`), no description,
cover, text, icon or theme, and expects a `posts` collection.

## What Bluesky's standard.site integration needs, and where it comes from

| Bluesky feature | Comes from |
|---|---|
| Rich standard.site card in the feed, likes (`site.standard.graph.recommend`), "View publication", subscribe | the post's `embed.external.associatedRefs` (document + publication strongRefs), **only** as returned by the AppView's `app.bsky.embed.getEmbedExternalView` |
| Composer finding the card when anyone pastes the link | `<link rel="site.standard.document">` on the update page, `<link rel="site.standard.publication">` on the home |
| Title, summary, cover crop | document `title`, `description` (≤300 chars of prose), `coverImage` (first image in the body, else `static/media/standard-site-cover.jpg`; ≤1 MB) |
| Reading time | document `textContent` (prose plus Builders lines as `Name (@handle): bio`) |
| Activity on the Atmosphere tab | document `bskyPostRef` (the cross-post) |
| Publication name, icon, colours, discovery | publication `name`, `description`, `icon` (the account's avatar blob), `basicTheme` (DESIGN.md ground/white; accent contrast ≥4.5), `preferences.showInDiscover` |
| Spec's domain proof (Bluesky doesn't check it) | `pages/.well-known/site.standard.publication.ts` |

**The byline.** Bluesky's card says "by @handle" for the account that owns
the document record (`associatedProfiles` in the AppView's
`views/external.ts`; `StandardSiteMetaRow.tsx` in social-app), and hides the
domain when it matches that handle. Here that's always **@buildersretre.at**.
Bluesky ignores the document's `contributors`; we still credit the writer
there (`{ did, role: "author" }`) for other standard.site readers.
`writers.ts` joins the entry's system `author_id` column (`ec_<collection>`)
to the DID Atmosphere Login recorded in `oauth_accounts`, one read-only
query on the `DB` binding: the plugin API has no DIDs and no author on
`ContentItem`, and the first admin keeps a real email. Users without an atproto sign-in get no credit; a failed lookup
never blocks publishing. Per-writer bylines would mean writing into each
writer's own repo, which we don't do.

**Never write refs the AppView hasn't verified.** It checks that
`publication.url + document.path` equals the page URL exactly (https, same
host), so `path` is the page's canonical `/updates/<slug>`, built from the
entry's slug (the ULID when there's none, as EmDash's loader does).

## Keys

- Records are keyed by `entryRkey(ULID)`, a deterministic TID from the
  entry's ULID (its millisecond plus the random part's low 20 bits, so
  monotonic ULIDs from one millisecond stay distinct). Every write is an
  idempotent `putRecord`; the document and the post share the rkey.
- On the page, `entry.id` is the **slug**; the ULID is `entry.data.id`.
  Hooks get the ULID as `content.id` and the slug as `content.slug`.

## Flow (`sync.ts`)

1. `content:afterPublish` → `publish(entry, { crosspost: true })`: record the
   entry state as `pending` (or `skipped: bluesky-post`) **first**, then
   ensure the publication, put the document, and `tryCrosspost`. A PDS
   failure part-way leaves it pending, and the retry cron calls `retry`
   (`publish` again, re-putting the document; every write is idempotent),
   which does nothing for an entry withdrawn meanwhile.
2. `tryCrosspost`: ask the AppView to verify the page; on success put the post
   (with refs and thumb), re-put the document with `bskyPostRef` (Leaflet's
   order), then mark `posted`. Not verified yet → stay `pending`; the
   `crosspost-retry` cron (every minute, scheduled only while something is
   pending) tries again, and after 24 h it gives up as `failed`.
3. `content:afterSave` on a live update re-puts the document (`refresh`),
   only for entries already published here. It never creates state: EmDash
   runs `afterPublish` deferred, so a state written here could beat it and
   skip the first cross-post. Updates live before the plugin get documents
   (`skipped: backfill`, no cross-post) from the `backfill` route.
4. `content:afterUnpublish` / `afterDelete` drop the state and delete the
   document and the cross-post (always both; deleting a missing record is a
   no-op). Nothing locks an entry, so every document write
   (`putLiveDocument`) and `tryCrosspost` re-read the state afterwards and
   take back their own writes if the entry was withdrawn meanwhile.
5. A post is never re-posted on edits: state lives in plugin KV
   (`entry:<ULID>`).

## Admin

- **Admin → Plugins → standard-site:** the account's app password
  (encrypted). Until it's set every hook is a no-op.
- Routes (Admin only): `status` (publication URI and each entry's state),
  `backfill` (documents for every live update, never cross-posted).

## Tests

`records.test.ts` (record shapes, keys, Bluesky-post detection),
`writers.test.ts` (the DID lookup) and
`sync.test.ts` (a fake PDS, AppView and site: publish/cross-post order, the
retry window, no re-post on edit, backfill, withdraw).
