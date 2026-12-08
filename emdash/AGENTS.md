# emdash/ — the EmDash port of buildersretre.at

buildersretre.at runs on [EmDash CMS](https://github.com/emdash-cms/emdash),
with the event logic in the `@work-right/emdash-plugin-gathering` plugin
(`Work-Right/emdash-plugin-gathering`).
- Spec: `docs/superpowers/specs/2026-12-04-emdash-plugin-design.md`.
- Plans: `docs/superpowers/plans/2026-12-04-emdash-gathering-core.md`, then later ones.

**This is the live site since 2026-12-06** (worker `buildtreat-emdash`,
custom domain `buildersretre.at`, no workers.dev or preview URL). The
SvelteKit site in `src/` is still deployed as `atmospheric-builders-retreat`,
but has no domain; its D1 is the archive. The cutover runbook and log are in
`docs/cutover-emdash.md`.

**Deploys: Workers Builds on push to `main`.** The `buildtreat-emdash`
worker has its own Workers Builds config (root directory `emdash`, branch
`main`), separate from the old SvelteKit worker's:
- **Build command** `bash scripts/ci-build.sh`; **deploy command**
  `pnpm exec wrangler deploy`. pnpm is pinned by `packageManager` here.
- **Build variables:** `SKIP_DEPENDENCY_INSTALL=1` (the script installs);
  `ORGANIZER_DIDS`; and `CONTRIBUTOR_DIDS` (secret, comma-separated: the
  same DIDs as the local file, which can't be in a public repo).
- **`ci-build.sh`** installs, installs the root project and runs
  `svelte-kit sync` (the site
  imports `../src/lib`, whose tsconfig extends the generated
  `.svelte-kit/tsconfig.json`), then `astro build`. `WORKERS_CI` makes the
  build refuse to run without organizers.
- **Changing contributors** means editing the `CONTRIBUTOR_DIDS` build
  secret (`cf builds workers edit`) and redeploying, as well as the local
  file.
- Both plugin repos are public (gathering since 2026-12-07), so the git
  dependencies need no credentials.
- Status: `cf builds list buildtreat-emdash` / `cf builds logs <uuid>`.

A manual deploy from this machine still works, with the local contributor
file:

```
cd emdash && ORGANIZER_DIDS=<did>[,<did>] pnpm deploy:site   # + ~/.config/buildtreat/contributor-dids.txt
```

Not `pnpm deploy`, which is pnpm's built-in command. The worker's
`EMDASH_ENCRYPTION_KEY` secret (it encrypts plugin secrets such as comail's
key) was set at cutover and persists across deploys. Bryan holds a copy.

## The site

An EmDash Cloudflare site (Astro 7). Plan: `docs/superpowers/plans/2026-12-05-emdash-site.md`.

```
cd emdash
pnpm install
pnpm test                                    # vitest (src/**/*.test.ts)
HOME=/tmp/emdash-home pnpm dev --port 4401 --host 127.0.0.1   # writable HOME for wrangler in Sesh
pnpm exec astro dev stop                     # it's a daemon: pkill doesn't stop it
```

In dev, sign in as admin with `/_emdash/api/setup/dev-bypass`. The seed runs on
the first request against an empty database.

- **Shared code.** `$lib` is aliased to `../src/lib` (`astro.config.mjs`, and
  `tsconfig.json` `paths`), so the site renders the live site's Svelte
  components, `content.ts` copy and markdown renderer as they are. `svelte` and
  `markdown-it` are deduped to this folder's copies; without that, files under
  `../src/lib` load a second Svelte runtime from the root `node_modules`. Only
  SvelteKit-coupled pieces get EmDash-native replacements in `src/components/`.
  - `src/shims/app-environment.ts` and `app-state.ts` stand in for SvelteKit's
    `$app/environment` and `$app/state` (aliased in `astro.config.mjs`,
    `tsconfig.json` and `vitest.config.ts`). `dev` is always false, so
    `photo-src.ts` is the identity, as in production.
  - `RetreatPage.svelte` is `RetreatHome.svelte` minus SvelteKit (route types,
    form actions, `StatusStrip`): same regions, nav, layout and styles. The
    status strip arrives as a snippet. If you change `RetreatHome`'s markup or
    styles before cutover, mirror the change here.
  - `publicDir` is `../static`, so hero art, grain and email images resolve at
    the same paths. In dev, Vite may serve only `emdash/`, `../src` and
    `../static` (`server.fs.allow`).
- **Page data** (`src/lib/site-data.ts`, tested): `publicSiteData()` builds the
  `SiteData` the components take, from published entries. It mirrors
  `loadSite` for a public viewer: the same renderer, preview rules, Pacific
  update days and ordering. `withGathering()` adds the plugin's part:
  - invite-only sections and updates from the plugin's `sections` route
    (called as the guest). Sections follow the public ones, since two stores
    can't share one order; an invited update leads an EmDash update from the
    same day;
  - who's coming from the public `attendees` route (entries without a
    verified handle are skipped);
  - plugin reads never break the page: a failure renders the public page.
- **Photo proxy** (`pages/media/site/[id].ts` + `lib/photo-proxy.ts`, tested):
  invite-only photos live in the private `SITE_MEDIA` R2 bucket. The page
  calls the plugin's raw `photos/file` route in-process as the guest, and the
  plugin re-checks visibility on every request. Anything the viewer can't see
  is a 404. Only jpeg/png/webp are served, with `private, max-age=300` (the live value); sign-out sends `Clear-Site-Data: "cache"`.
- **Update pages** (`pages/updates/[id].astro` + `components/UpdatePage.svelte`,
  the live `routes/updates/[id]` minus SvelteKit): an EmDash `updates` entry
  by id or slug, else (signed in) an invite-only update from the plugin. Day
  labels and tags come from the stream's own builders (`updatePosts`,
  `invitedPost`). Invite-only pages are `noindex` and `private, no-store`;
  anything unseen is a 404. The admin's **Preview** (a signed `_preview`
  token) renders the draft; an unpublished one is dated today, and a preview
  is always `private, no-store` and `noindex`. Public update pages carry
  `<link rel="site.standard.document">` (the home carries the publication's).
- **standard.site + Bluesky** (`src/plugins/standard-site/`, its own
  AGENTS.md): every public update is published from @buildersretre.at as a
  standard.site document and cross-posted to Bluesky with a verified
  standard.site card, unless the update is itself a Bluesky post. The app
  password goes in Admin → Plugins → standard-site.
- **Caching:** the home is never route-cached. Astro's route cache keys by
  URL alone and answers before the page renders, so a cached anonymous home
  would reach signed-in guests too. It is `private, no-store` for everyone.
  Public update pages may be route-cached: they read the same for everyone.
- **`/attendee`** is the attendees' door, as on the live site: signed out →
  `/?signin`, which opens the sign-in sheet. The hero drops its pill once the
  retreat starts. A failed sign-in lands on `/?signin=failed`, which opens it too.
- **Content model** (`seed/seed.json`). The plugin's sections render as
  invite-only, so keep public content in EmDash and invited/hidden content in
  the plugin.
  - `retreat_sections` (title, rich-text `body`, `order`) and `updates`
    (title, rich-text `body`) hold **public** content only.
  - Bodies are Portable Text from EmDash's rich-text editor, rendered by
    `src/lib/body.ts`: runs of text go through `portableTextToMarkdown` and
    the live site's `$lib/markdown/render` (`html: false`), so pages look the
    same as markdown did (clamped headings, ledgers, `rel` on links, unsafe
    link marks dropped). Markdown strings still render (the plugin's
    invite-only bodies, and entries saved before the switch).
  - **Builders block** (`src/plugins/builders.ts`, a site-local native
    plugin registered inline in `astro.config.mjs`): "Builders" in the
    editor's slash menu, one person per line, `@handle (Name) — bio`. It
    renders as people cards (`$lib/markdown/builders`, the same cards as a
    markdown ```builders fence) with the appview's avatar, name and verified
    handle; no bio → their Bluesky bio. Profiles load once per page
    (`lib/builder-profiles.ts`: fixed appview host, 3 s timeout, Workers Cache
    API for an hour); an unknown or stale handle renders as written.
  - **Images** inserted in the editor render as figures (EmDash media only;
    external image URLs are dropped). Other block types (embeds, HTML, tables) are left off the page.
  - **Markdown → rich text, once:** `node emdash/scripts/body-to-portable-text.ts
    --site <origin> --token-file <file> --backup <file>` (logic and safety
    notes in `lib/body-migration.ts`). EmDash can't retype a TEXT column as
    JSON, so it backs up the bodies, drops and re-creates `body`, and writes
    them back (```builders fences become Builders blocks). Re-runnable; it
    refuses entries with unpublished drafts.
  - The collection isn't called `sections` because EmDash already has a core
    "sections" feature for reusable blocks.
  - Invite-only sections, photos, registrations and who's coming live in the
    gathering plugin's storage. **Never put them in EmDash content:** any
    signed-in user has `content:read`.
- **Who can sign in.** Any atproto account can sign in as a guest; the
  gathering plugin decides what each DID sees. Atmosphere Login, for the
  admin, admits `ORGANIZER_DIDS` (Bryan's DID) plus the contributor list
  (organizers only during cutover). See "Sign-in" below.
- **Contributors (people who write posts)** come in two ways:
  - **Atmosphere sign-in (the main path):** their DID is on the contributor
    list, `~/.config/buildtreat/contributor-dids.txt` on the deploy machine
    (one DID per line, `# handle` comments; never committed: the repo is
    public and the list says who's attending). `signin-allowlist.mjs` adds
    it to Atmosphere Login's allowlist with `defaultRole: 20`, so a first
    sign-in arrives as **Contributor**. The list is fixed at build time:
    edit the file, then redeploy. `pnpm deploy:site` refuses to build
    when the file is missing or lists no DIDs (`CONTRIBUTOR_DIDS=` empty
    means "none"), so a deploy can't silently lock contributors out. Removing a DID and
    redeploying blocks their next sign-in; also lower or disable them in
    Admin → Users. Atmosphere asks for `transition:generic` on the consent
    screen; EmDash never uses it (the session is discarded after sign-in).
    **No first-admin claims:** while setup isn't complete, EmDash makes the
    first allowed Atmosphere sign-in the Admin. So a build with contributors
    closes every Atmosphere route until `emdash:setup_complete` is set
    (`src/middleware.ts` + `lib/setup-guard.ts`, fails closed). Set up a fresh
    database with `CONTRIBUTOR_DIDS=` (organizers only), then add them.
  - **Passkey invite:** Admin → Users → **Invite** with an email and a role
    (comail sends it, or the admin shows a link). No redeploy.
  - **Contributor** writes and edits their own drafts in Updates only (see Known
    gaps) and uploads media; an
    Author or above publishes. **Author** also publishes and deletes their
    own posts. Both are below the plugin's organizer tier (Editor and up),
    so they get only the public view of guest data, and plugin admin routes
    need Admin.
- **`/organizer`** (the old console's address) redirects to `/_emdash/admin`.
- **Plugins:** EmDash's forms plugin is an npm package, pinned exactly (see
  "Future-retreats list"). The others are git dependencies pinned to merged commits of
  `Work-Right/emdash-plugin-gathering` and `Work-Right/emdash-plugin-comail`.
  Both repos are public, so Workers Builds fetches them without credentials.
- **Mail.** comail is configured with the live site's `EMAIL_FROM`, and tags
  the gathering plugin's mail as `broadcast`. Its API key and DID go in Admin →
  Plugins → comail.

## What's here

| Path | What |
|---|---|
| `seed/seed.json` | EmDash seed: site settings and the two public collections. |
| `seed/registration-form.json` | Today's registration form as a plugin form definition, generated from `src/lib/content.ts` by `scripts/emdash/seed-form.ts`. Field names equal the D1 `registrations` columns, so the plugin's buildtreat import maps existing rows 1:1. **Don't hand-edit it.** Change `content.ts` (or `REG_DEADLINE`) and run `node scripts/emdash/seed-form.ts`. `scripts/emdash/seed-form.test.ts` fails when the two drift. |
| `seed/future-retreats-form.json` | The future-retreats sign-up, a forms-plugin definition. Hand-edited; created by `scripts/emdash/future-retreats-form.ts` (see "Future-retreats list"). |

The tools live in `scripts/emdash/` (run them with plain `node`, which strips
TypeScript types natively):
- `seed-form.ts` writes the seed above.
- `export.ts` exports production D1 for the plugin's `import` route:
  ```
  node scripts/emdash/export.ts --form-id <id> --out /tmp/gathering-import.json
  ```
  It runs seven read-only SELECTs (one batch) through the logged-in `cf` CLI:
  invites, late passes, registrations, the waitlist, and the site's sections,
  photo metadata and who's-coming curation. The output holds registrant PII,
  so it is written with mode 0600, and the script refuses any path inside a
  git checkout.
- `public-content.ts` recreates the export's **public** sections and updates as
  EmDash entries through the content API (idempotent by title).

## Cutover

Runbook: `docs/cutover-emdash.md`. The short version:

- On an empty database, the first allowed Atmosphere sign-in becomes Admin, so
  the site must not be reachable until Bryan is Admin. Setup, form, import and
  public content all run locally first: `ORGANIZER_DIDS=… pnpm cutover:dev`,
  which uses `wrangler.cutover.jsonc` (the real D1 and R2, as remote bindings)
  on 127.0.0.1:4401. It needs the real `HOME`, where Wrangler's login lives.
- `astro.config.mjs` refuses an empty `ORGANIZER_DIDS` under Workers Builds
  (`WORKERS_CI`), `cutover:dev` and `pnpm deploy:site`.
- `cutover-config.test.ts` keeps the two wrangler configs' ids in step.
- Photos don't move: `SITE_MEDIA` is the live site's bucket, and imported
  photos keep their ids as keys.
- Production D1 is only read here. Writes to prod D1 stay with Bryan.

## Sign-in

Two separate sign-ins:

- **Guests: the site's own identity-only atproto OAuth** (`src/lib/guest/`,
  tested), built with `@atcute/oauth-node-client` like EmDash's own client,
  but with `scope: "atproto"`.
  - **Endpoints:** `/oauth/client-metadata.json` (the client id),
    `POST /oauth/login` `{ handle, returnTo }` → `{ url }`, `/oauth/callback`,
    and `POST /oauth/logout`.
  - **Where state lives:** OAuth state is kept in the visitor's Astro session.
    `returnTo` travels in the OAuth state and is validated in and out
    (`lib/return-to.ts`).
  - **What's stored:** after the callback, only the PDS-verified DID is kept,
    in a regenerated Astro session under `guest`. Tokens are never kept.
  - **Same-origin checks:** state-changing endpoints require it (`Origin`).
  - In dev it's a loopback client (RFC 8252) on `127.0.0.1`.
- **Calling the plugin as a guest** (`src/lib/plugin.ts`): `callGathering()`
  runs the plugin's routes **in-process**, through `withEmDashRuntime` +
  `runtime.handlePluginApiRoute`, with `caller.id` set to the guest's DID. The
  plugin trusts a DID-shaped caller id (gathering PR #6) because EmDash's
  HTTP dispatch only ever sets callers from real sessions, whose user ids are
  ULIDs. Never pass a DID that didn't come from `getGuest()`. Browser
  endpoints `POST /api/register` and `/api/decline` forward to the plugin this
  way: same origin, and a guest session required.
- **Organizers and contributors: Atmosphere Login** (EmDash's) into
  `/_emdash/admin`, limited to `ORGANIZER_DIDS` (comma-separated env at build
  time; never committed) plus the contributor list (see Contributors above).
  It asks for `atproto transition:generic`, which is why guests don't use it.
  Cutover sessions (`EMDASH_CUTOVER=1`) admit organizers only: on a fresh
  database the first allowed sign-in becomes Admin.
- **The shared sign-in sheet** (`$lib/auth/SignInSheet.svelte`) works
  unchanged through `src/shims/atproto-client.ts`, aliased as
  `@svelte-atproto/oauth/client`: `login()` → `/oauth/login`, `logout()` →
  `/oauth/logout`.
- **The sheet's invite pre-flight** (`GET /api/invited`) doesn't exist here
  yet. It fails open, and the plugin decides tiers after sign-in.
- **Dev sign-in:** run dev with `--host 127.0.0.1` (otherwise it may listen
  on `localhost` only) and open `http://127.0.0.1:4401`. The loopback
  client's callback is on 127.0.0.1, and the session cookie holding the
  OAuth state belongs to the host you started on.
- **Dev quirk:** right after `pnpm build`, the first `pnpm dev` often exits
  before it's ready. Run it again.

## Status and registration

- **Status strip** (`components/Status.svelte` + `lib/status.ts`, tested): the
  live strip's states from the plugin's `me`, for signed-in guests only. The
  waitlist join form arrives with the plugin's
  waitlist (buildtreat #165).
- **Registration** (`/register`, `components/RegisterForm.svelte` +
  `lib/form-view.ts`, tested):
  - renders the plugin's active form definition in the live registration look;
  - show-when conditions match the plugin's, and `form-view.test.ts` checks
    parity against the plugin's own `conditions.ts`;
  - only visible answers are posted, to `/api/register`; `/api/decline`
    declines;
  - the plugin validates, and field errors come back by name;
  - a field labelled like its section heading keeps the label for screen
    readers only.
  - **Page states:**
    - no guest → `/`;
    - not invited → `/`;
    - no active form → "isn't open yet";
    - gate closed and not registered → the closed line;
    - otherwise the form, prefilled from the saved registration.
  - "Registered" needs recorded agreements, as in the strip: a confirmed
    guest without them (say, after a new agreement version) sees the form.

## Future-retreats list (forms plugin)

- **What:** `/future-retreats` lets anyone leave a name, email, optional
  handle and "what are you building", plus a required consent box, to hear
  when the next retreat is announced. The home footer links to it
  (`siteHome.futureLead`/`futureLink`; page copy is `futureRetreats` in
  `$lib/content`).
- **The plugin:** EmDash's own `@emdash-cms/plugin-forms` (id `emdash-forms`,
  pinned exactly), registered in `astro.config.mjs`. It owns the fields,
  validation, honeypot spam check, storage and the admin's **Forms** and
  **Submissions** pages (CSV export there). Submissions are `plugins:read`
  (Editor and up); Contributors and anonymous visitors can't read them.
- **The page** renders the plugin's `<Form id="future-retreats">` in the
  registration page's frame, restyling the plugin's `ec-form-*` markup with
  the site's tokens (the plugin's own stylesheet isn't imported). It asks the
  plugin's public `definition` route first (`lib/future-form.ts`, tested): a
  missing or paused form shows `futureRetreats.unavailable` instead of an
  empty page. To close the list, pause the form in Admin → Forms.
- **The form definition** is `seed/future-retreats-form.json`. The plugin
  keeps forms in its own storage, not in the EmDash seed, so create it once
  per database:
  ```
  node scripts/emdash/future-retreats-form.ts --site https://buildersretre.at --token-file <admin-scoped token>
  ```
  It skips a form whose slug exists, so admin edits survive.
- **Submission emails:** the admin's form editor has no field for the
  plugin's `notifyEmails` (only the daily-digest toggle), and addresses
  aren't committed (public repo). Set them with the same script:
  ```
  node scripts/emdash/future-retreats-form.ts --site https://buildersretre.at --token-file <admin-scoped token> --notify you@example.com[,…]
  ```
  (`--notify none` clears them). Only that setting changes, and saving the
  form in the admin keeps it, as long as the editor was opened after the
  script ran (an editor left open from before saves its older copy). One email per submission, reply-to the
  submitter, sent through comail; the digest toggle in the admin batches
  them daily instead.
- **Checkbox values:** the plugin submits a checkbox's `defaultValue` as its
  value but records only `on`/`true`/`1` as checked, so a custom value saves
  a ticked box as `false`. Leave `defaultValue` off checkboxes (the seed test
  enforces it).
- **Contributors may submit:** `lib/contributor-scope.ts` opens exactly the
  forms plugin's public `submit` and `definition` routes below Editor; every
  other plugin route stays refused.
- **Not used:** the editor's "Form" Portable Text block. Bodies render
  through `src/lib/body.ts`, which drops block types it doesn't know, so a
  form embedded in a section or update won't show. Link to the page instead.
- **No autoresponder** on purpose: with only a honeypot, a public form that
  emails whatever address is typed in can be used to send mail to strangers
  and would eat comail's warming limits. If spam shows up, add Turnstile keys
  in the plugin's settings and switch the form's spam protection.

## Known gaps

- **`SITE_MEDIA` is the live site's private photo bucket.** Keep it private,
  with no public access or custom domain. Both sites read it until the old
  one is retired.
- **Bluesky posts in the stream** (`site_bsky_posts`) aren't ported.
- **The survey and its availability data aren't exported.** The survey is
  retired.
- **The guest sign-in is a workaround.** It goes away if the upstream
  proposal (`docs/upstream/emdash-atproto-visitor-sign-in.md`: `openSignup`,
  `returnTo`, `identityOnly`) and a DID on plugin `UserInfo` land. Until then
  it's the site's code to maintain.
- **Guest sessions need the `SESSION` KV binding in production.** Provisioned
  (`wrangler.jsonc`); the Cloudflare adapter wires a local one in dev.
- **Below Editor, writes are Updates-only.** EmDash roles aren't per
  collection, so `src/middleware.ts` (`lib/contributor-scope.ts`) refuses
  with 403 any non-GET from a Contributor or Author to EmDash's API unless
  the route's `[collection]` is `updates`, or it's media, their own
  `auth/` routes, or visitor comments. It fails closed: revision restore,
  MCP, plugin routes and any route a future EmDash adds are refused. It
  matches Astro's resolved route and decoded param, not the raw path.
  Reads stay open, so Retreat sections still show in their admin sidebar;
  saving there fails. A new admin feature Contributors need may need adding
  to `OPEN_ROUTES`.
