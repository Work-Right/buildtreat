# EmDash plugin extraction + site port — design

**Date:** 2026-12-04
**Status:** Approved by Bryan, 2026-12-04. Decisions are recorded in §8.
**Tracking:** chainlink #150 (spike subissues #151–#154 closed with findings),
#155 (upstream auth-atproto PR).
**Scope:** Move what buildtreat does into a reusable plugin for EmDash CMS, then
rebuild buildersretre.at as an EmDash site that uses it. **Nothing changes on the
live site until after the retreat (Dec 4–7).**

## 1. What EmDash is (verified against `emdash-cms/emdash` @ 3586a70, emdash 1.7.0)

- An Astro integration (`emdash()` in `astro.config.mjs`) with `output: "server"`.
  On Cloudflare it uses D1 for content, R2 for media, optional KV for the query
  cache, a Durable Object for co-editing, and a Cron Trigger for scheduled work.
  The admin UI is React at `/_emdash/admin`.
- **atproto, in three places:**
  1. `@emdash-cms/auth-atproto` ("Atmosphere Login"): atproto OAuth for CMS users.
  2. `@emdash-cms/plugin-atproto`: one-way standard.site syndication
     (`site.standard.publication` / `site.standard.document`) with an app
     password. This is the same job as our `lib/server/site/standard-site.ts`.
  3. The plugin registry lives on atproto (`@handle/slug` plugin names).
  Content itself lives in D1, not on a PDS.
- **There are two plugin formats:**
  - *Sandboxed* plugins run as Dynamic Workers with 50 ms CPU, 30 subrequests,
    no bindings and no visitor identity on public routes, and use Block Kit
    admin UI. They are **not viable** for us.
  - *Native* plugins (`definePlugin`, npm package, in-process) can have React
    admin pages, Astro components (`componentsEntry`), cron, email and network
    access, and per-plugin document storage.

## 2. Spike results (scratch site: EmDash 1.7.0 starter, Cloudflare template)

| # | Question | Answer |
|---|---|---|
| 151 | Can a native plugin know the signed-in visitor's DID? | **Yes.** atproto sign-in stores `oauth_accounts(provider='atproto', provider_account_id=<DID>)`. An Astro page with a session gets `locals.user` and `locals.emdash.db` and can resolve the DID. A native plugin route with `permission: "content:read"` gets `ctx.user` for a Subscriber (role 10), with cookies intact on `ctx.request`. `UserInfo` has no DID field; the user's synthetic email `did-plc-…@atproto.invalid` encodes it, but parsing that is fragile. |
| 152 | Open atproto sign-in, with the invite gate owned by the plugin? | **No, as shipped.** Self-signup is refused unless `allowedDIDs` or `allowedHandles` is set. Handle patterns are exact or `*.suffix` only, so there's no catch-all. The config is static. The callback always redirects to `/_emdash/admin`, with no return-to. |
| 153 | Svelte inside an EmDash Astro site? | **Yes.** `@astrojs/svelte` + Svelte 5.60 work next to `@astrojs/react` and `emdash`. A `client:load` island hydrated in Chromium (runes, props, events), and `astro build` with `@astrojs/cloudflare` succeeded. |
| 154 | Getting D1 data into plugin storage? | Plugin collections live in `_plugin_storage` (JSON plus revision and unique-scope bookkeeping). Import through an admin-only plugin route that calls `ctx.storage.<collection>.putMany()`, fed by a JSON export of our D1 tables. Never write raw SQL into that table. |

Also observed: **anonymous** public requests get a reduced `locals.emdash` with
no `db`. This is by design, to keep the logged-out path fast. Public pages read
plugin data through the plugin's public routes or Astro components, not raw DB
access.

## 3. Shape of the extraction

Two packages in a new repo under `Work-Right`:

1. **`emdash-plugin-gathering`** (native). It handles invite-only events:
   - invites (allowlist with DID pinning, late passes, waitlist + promote)
   - registration (configurable fields, confirm/decline, organizer edits)
   - "who's coming" (curated attendees + blurbs)
   - broadcasts (email + Bluesky DM, audience snapshots, resumable sends)
   - CSV exports
   - tier-gated sections (public / invited / hidden)
   - private photos
   - an admin-only import route

   Its entry points are `entrypoint`, `adminEntry` (React pages: Invites,
   Registrations, Broadcasts, Attendees, Sections) and `componentsEntry` (Astro
   components that wrap Svelte islands for the visitor-facing flows).
2. **`emdash-plugin-comail`** (tiny, native). It registers an
   `email-transport` provider for comail.at, so any EmDash plugin's
   `ctx.email.send()` goes through comail. It is useful well beyond this event.

The **site** (`buildersretre.at`) becomes an EmDash Astro project: the Dusk
Feed theme, page templates, the plugin config and the event copy.

### What we drop or replace

| Ours today | Becomes |
|---|---|
| `@svelte-atproto/oauth`, KV session stores, `returnToFix` hook | Atmosphere Login (after the #155 upstream change) or our own visitor OAuth (fallback, §5) |
| `standard-site.ts` + `tid.ts` + well-known route (≈700 lines) | `@emdash-cms/plugin-atproto` |
| `bsky-posts.ts` stream embeds | `@emdash-cms/plugin-embeds`, or keep ours if its card is insufficient |
| Survey UI + `/api/response` (already orphaned) | Dropped. The availability heatmap could be a later v2 module, reusing `aggregate.ts` and `dates.ts`. |
| `ORGANIZER_DIDS` / `DEVELOPER_DIDS` | EmDash roles. Organizers are Admin. Developers are Editor, which gives access to content and sections but not to registrant routes, whose permission is `plugins:manage`. |
| D1 migrations 0001–0011 | Plugin storage collections (§4) + EmDash content |

### What carries over largely unchanged

- Pure TypeScript: `aggregate.ts`, `dates.ts`, the registration model, the CSV
  formula guard, `strip-metadata.ts`, `image-size.ts`, and the transports in
  `messaging/`.
- Their tests (most of the ≈4,600 test lines).
- The Svelte visitor flow (registration, sign-in sheet) as islands that call
  plugin routes instead of SvelteKit form actions.

### What gets rewritten

- **The organizer console** (≈3,500 lines of Svelte in `lib/organizer`, plus
  ≈1,800 in `lib/site/console`) becomes **React admin pages**. This is the
  biggest single cost.
- **Page shells and the theme** move from SvelteKit routes and layout to Astro
  layouts. `DESIGN.md` tokens move over as-is.

## 4. Data model (plugin storage collections)

Queries can filter only on declared indexes and return at most 100 per page.
Our data is small (on the order of 100 people), so paging is fine.

| Collection | id | Indexes | From |
|---|---|---|---|
| `invites` | ulid | `did`, `handle`, `kind` (allow / latePass), `uniqueIndexes: ["did"]` | `allowlist`, `late_passes` |
| `waitlist` | DID | `status`, `createdAt` | `waitlist` |
| `registrations` | DID | `status`, `updatedAt` | `registrations` |
| `broadcasts` | ulid | `createdAt`, `channel` | `broadcasts` |
| `broadcastRecipients` | `${broadcastId}:${did}` | `broadcastId`, `status` | `broadcast_recipients` |
| `featured` | DID | `order` | `site_featured` |
| `sections` | ulid | `kind`, `visibility`, `order`, `publishedAt` | `site_sections` (invited / hidden only, see §6) |
| `photos` | ulid | `sectionId`, `visibility` | `site_photos` (metadata only; bytes in R2, see §6) |

`compareAndSet` replaces our optimistic `updatedAt` check. Settings
(`ctx.settings`, with secret fields encrypted by `EMDASH_ENCRYPTION_KEY`) hold
everything that is a wrangler var or secret today: deadlines, DM sender
credentials, and the comail key (in the comail plugin).

## 5. Identity

- **Organizers** sign in to `/_emdash/admin` with Atmosphere Login. An
  `allowedDIDs` list is fine for staff.
- **Visitors**, preferred path: the **#155 upstream PR** to `auth-atproto`. It
  adds `openSignup: true` (anyone can sign in as `defaultRole`, Subscriber) and
  a validated same-origin `returnTo`. It also asks for the linked atproto DID to
  be exposed on the plugin `UserInfo`, so we don't parse the synthetic email.
  The plugin then:
  - keys everything by DID
  - decides the tier (organizer / invited / public) itself
  - exposes visitor routes with `permission: "content:read"`, which gives
    `ctx.user` for signed-in Subscribers
- **Visitors**, fallback if upstream declines or stalls: a companion Astro
  integration in the plugin package that injects `/oauth/*` routes and a
  middleware with its own atproto OAuth session, separate from EmDash users.
  This is essentially a port of today's `hooks.server.ts` + `lib/auth/`. It
  costs more, because we keep owning OAuth.

## 6. Two leak risks the port must design around

1. **Invited-only content must not become core EmDash content.** Any
   signed-in Subscriber has `content:read`, so the core content API would serve
   invited-tier sections to every visitor who signs in, including uninvited
   ones. Invited and hidden sections therefore live in plugin storage and are
   served only through tier-checked plugin routes or components. Public
   sections and updates can be ordinary EmDash content, and updates are what
   standard.site syndicates. Venue specifics remain email-only, as today.
2. **Invited-only photos must not go in the EmDash media library**, which
   serves files by URL. Keep the private R2 bucket. The plugin's tier-checked
   route streams the bytes, as `/media/site/[id]` does today. To verify in v1:
   how a native plugin reaches an R2 binding (most likely through the site
   passing `env` or the bucket to `createPlugin()` options).

## 7. Phases and sizing

| Phase | Work | Size |
|---|---|---|
| 0 | Upstream #155 PR (openSignup, returnTo, DID on UserInfo). Its outcome picks §5's path. | 1–2 days + review wait |
| 1 | Plugin core: collections, invite gate, registration routes, broadcasts, CSV, import route, ported tests | ~1.5 weeks |
| 2 | comail transport plugin | 1–2 days |
| 3 | React admin pages (console + sections/photos/attendees editor) | ~2 weeks |
| 4 | Site: Astro theme (Dusk Feed), Svelte islands, plugin-atproto config, content import, markdown → Portable Text for public sections | ~1 week |
| 5 | Cutover: export D1/R2 → import, DNS, OAuth client metadata on the new origin, standard.site publication continuity (same DID, same record keys) | 2–3 days |

These are rough working-time estimates. Most of the risk is in Phase 3 (no
Svelte in EmDash's admin) and in §5's fallback path, if we have to take it.

## 8. Decisions (Bryan, 2026-12-04)

1. **Port now.** Build the plugin and the new site alongside the live one. The
   live SvelteKit site stays untouched on `main` until cutover (Phase 5).
2. **Form builder: yes.** Registration fields are organizer-configurable.
   We reuse the field model of `@emdash-cms/plugin-forms` (MIT): pages,
   13 field types, `{field, op: eq|neq|filled|empty}` conditions. We add an
   `agreement` field type (versioned document + checkbox) for the waiver and
   code of conduct. The admin builder UI adapts that plugin's React editor
   with attribution. We still own the registration record: keyed by DID,
   confirm/decline, owner and organizer edits, CSV. Their submissions are
   anonymous, so they can't be used directly. Today's fixed form ships as the
   seed definition.
3. **Upstream first, but not blocking.** Only existing attendees will sign
   in, so Atmosphere Login with a static `allowedDIDs` list of attendees
   works today. The post-sign-in landing in `/_emdash/admin` gets a
   site-side middleware fix, the same trick as today's `returnToFix`. The
   upstream change goes through EmDash's process (`proposals/README.md`):
   - Features need an accepted design PR before any implementation PR.
   - Their AI policy says **agents may not open design PRs**. Claude drafts
     the feature plan (`docs/upstream/emdash-atproto-visitor-sign-in.md`),
     and Bryan reviews, edits and opens it himself.
   - Exposing the DID on plugin `UserInfo` touches the plugin surface, which
     means an RFC path (Ideas Discussion first), so it's a separate track.
   - Until then, the plugin reads the DID from the synthetic
     `did-…@atproto.invalid` email, behind a single `didFromUser()` function.
4. **Name:** `Work-Right/emdash-plugin-gathering`.
5. Learning exercise on the plugin trust model: Dec 5.

## Appendix: spike checks (scratch project, not committed)

- An Astro page with a session: `locals.user` →
  `oauth_accounts.provider_account_id` gave `did:plc:…` for a seeded
  Subscriber.
- Plugin route `whoami` (`permission: "content:read"`):
  `{ user: { role: 10, email: "did-plc-…@atproto.invalid" }, cookieVisible: true }`.
  Storage `put` + indexed `query` round-tripped.
- Public plugin route: `ctx.user === null`. The same route without a session
  returned `401 UNAUTHORIZED`.
- Svelte island: two clicks gave `… · 2`. `astro build` completed.
