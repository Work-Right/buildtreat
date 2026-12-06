# emdash/ — the EmDash port of buildersretre.at

The next version of this site runs on [EmDash CMS](https://github.com/emdash-cms/emdash),
with the event logic in the `@work-right/emdash-plugin-gathering` plugin
(`Work-Right/emdash-plugin-gathering`).
- Spec: `docs/superpowers/specs/2026-12-04-emdash-plugin-design.md`.
- Plans: `docs/superpowers/plans/2026-12-04-emdash-gathering-core.md`, then later ones.

**Nothing here is deployed.** Workers Builds builds the repo root, and this
folder has its own `pnpm-workspace.yaml`, so it's a separate pnpm root that the
root install never touches. Its `wrangler.jsonc` has no routes and no resource
ids. The live SvelteKit site keeps running from `src/` until cutover, when
this folder's site replaces it.

## The site

An EmDash Cloudflare site (Astro 7). Plan: `docs/superpowers/plans/2026-12-05-emdash-site.md`.

```
cd emdash
pnpm install
pnpm test                                    # vitest (src/**/*.test.ts)
HOME=/tmp/emdash-home pnpm dev --port 4401   # wrangler wants a writable HOME in Sesh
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
  update days and ordering. Invite-only sections, photos and who's coming
  arrive with the tier wiring (Plan 5b, Tasks 4 and 5a).
- **Content model** (`seed/seed.json`):
  - `retreat_sections` (title, markdown `body`, `order`) and `updates` (title,
    markdown `body`) hold **public** content only.
  - Bodies are markdown in a `text` field, rendered by `$lib/markdown/render`
    (`html: false`).
  - The collection isn't called `sections` because EmDash already has a core
    "sections" feature for reusable blocks.
  - Invite-only sections, photos, registrations and who's coming live in the
    gathering plugin's storage. **Never put them in EmDash content:** any
    signed-in user has `content:read`.
- **Who can sign in.** Atmosphere Login admits `ATTENDEE_DIDS` /
  `ATTENDEE_HANDLES` (comma-separated env at build time; never committed). With
  neither set, only the first admin can sign up.
- **Plugins** are git dependencies pinned to merged commits of
  `Work-Right/emdash-plugin-gathering` and `Work-Right/emdash-plugin-comail`.
  Both repos are private, so a deploy needs Workers Builds access to them, or
  needs them public. That's a cutover prerequisite.
- **Mail.** comail is configured with the live site's `EMAIL_FROM`, and tags
  the gathering plugin's mail as `broadcast`. Its API key and DID go in Admin →
  Plugins → comail.

## What's here

| Path | What |
|---|---|
| `seed/seed.json` | EmDash seed: site settings and the two public collections. |
| `seed/registration-form.json` | Today's registration form as a plugin form definition, generated from `src/lib/content.ts` by `scripts/emdash/seed-form.ts`. Field names equal the D1 `registrations` columns, so the plugin's buildtreat import maps existing rows 1:1. **Don't hand-edit it.** Change `content.ts` (or `REG_DEADLINE`) and run `node scripts/emdash/seed-form.ts`. `scripts/emdash/seed-form.test.ts` fails when the two drift. |

The tools live in `scripts/emdash/` (run them with plain `node`, which strips
TypeScript types natively):
- `seed-form.ts` writes the seed above.
- `export.ts` exports production D1 for the plugin's `import` route:
  ```
  node scripts/emdash/export.ts --form-id <id> --out /tmp/gathering-import.json
  ```
  It runs three read-only SELECTs through the logged-in `cf` CLI. The output
  holds registrant PII, so it is written with mode 0600, and the script
  refuses any path inside a git checkout.

## Cutover data path (rehearse on a scratch EmDash site first)

1. On the new site, as Admin, POST the seed to the plugin's `forms/save`
   (`{ id: null, revision: null, definition: <seed> }`), then call
   `forms/activate` with the returned id.
2. Run `node scripts/emdash/export.ts --form-id <that id> --out /tmp/gathering-import.json`.
3. POST the file to the plugin's `import` route.
4. Check the `notes` in the response, then compare
   `registrations/list` counts with `/organizer` on the old site.
5. Delete `/tmp/gathering-import.json`.

Production D1 is only read here. Writes to prod D1 stay with Bryan.

## Sign-in

- **Atmosphere Login** handles sign-in. The live site's sign-in sheet
  (`$lib/auth/SignInSheet.svelte`) works unchanged through
  `src/shims/atproto-client.ts`, which is aliased as
  `@svelte-atproto/oauth/client`: `login()` posts to
  `/_emdash/api/auth/atproto/login` with the current page as `returnTo`, and
  `logout()` posts to `/_emdash/api/auth/logout`.
- **Returning guests to their page** (`src/middleware.ts` +
  `src/lib/return-to.ts`, tested; mirrors the live `returnToFix`):
  - the login POST's `returnTo` is validated (same-origin path, never
    `/_emdash/…`) and kept in the `abr_return_to` cookie (HttpOnly, Lax,
    10 minutes);
  - a callback that redirects exactly to `/_emdash/admin` is sent there
    instead, and the cookie is always cleared;
  - error redirects are left alone.
- **The sheet's invite pre-flight** (`GET /api/invited`) doesn't exist here
  yet. It fails open by design, so the invite gate is Atmosphere's
  `allowedDIDs` / `allowedHandles` at the callback.
- **Dev quirk:** right after `pnpm build`, the first `pnpm dev` often exits
  before it's ready. Run it again.

## Known gaps

- **Photos (R2), sections, updates and who's coming** move in later plans
  (plugin Phase 3, then the site port).
- **The survey and its availability data aren't exported.** The survey is
  retired.
- **Sign-in asks guests for broad account access.** Atmosphere Login
  hardcodes `scope: "atproto transition:generic"`, where the live site asks
  for `atproto` (identity) only. A guest's PDS consent screen will ask for much
  more than we use (EmDash stores no tokens after the callback). There's no
  config for it; the fix is upstream, as `identityOnly` in
  `docs/upstream/emdash-atproto-visitor-sign-in.md`. Resolve before cutover.
