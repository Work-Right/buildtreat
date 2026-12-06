# EmDash site (Plan 5b) implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans (or subagent-driven-development) to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** buildersretre.at running on EmDash in `emdash/`, rendering today's retreat home from EmDash content plus the gathering plugin. Guests sign in with Atmosphere Login, land back where they started, and register through the plugin's form. Nothing deploys yet; cutover is Plan 6.

**Architecture:** `emdash/` is a standalone EmDash Cloudflare site (Astro 7, its own `package.json` and lockfile), outside the root pnpm workspace and outside Workers Builds. **It reuses the live site's Svelte components directly** through a Vite `$lib` alias to `../src/lib`, so there's one source of truth until cutover moves `src/lib` into `emdash/`. Only SvelteKit-coupled pieces get EmDash-native replacements:
- the sign-in sheet;
- the status strip;
- the registration flow, which used `$app/forms` / `enhance` and `@svelte-atproto/oauth/client`.

Pages assemble the same props `loadSite()` produces today, from three sources:
- EmDash collections for public sections and updates;
- the gathering plugin for tier, registration and (after plugin Phase 3) invited sections, photos and who's coming;
- `lib/content.ts` copy.

**Tech stack:** EmDash 1.7 (`emdash`, `@emdash-cms/cloudflare`, `@emdash-cms/auth-atproto`), Astro 7 + `@astrojs/svelte` + `@astrojs/react` (the admin needs it) + `@astrojs/cloudflare`, `@work-right/emdash-plugin-gathering`, `@work-right/emdash-plugin-comail`.

Spec: `docs/superpowers/specs/2026-12-04-emdash-plugin-design.md` (§3–§6, §8).

## Global constraints

- **Nothing in `emdash/` deploys.**
  - The wrangler `name` is `buildtreat-emdash`, with no `routes` and no custom domain.
  - Root `pnpm-workspace.yaml` stays `packages: ['.']`.
  - The root build never imports `emdash/`.
- **pnpm only.** `emdash/pnpm-lock.yaml` is committed with every `emdash/package.json` change.
- **The plugins are git dependencies:** `github:Work-Right/emdash-plugin-gathering#<sha>` and `github:Work-Right/emdash-plugin-comail#<sha>`, pinned to merged commits.
  - Both repos are private today.
  - Before any deploy, Workers Builds needs read access or the repos need to be public. That's tracked as a Plan 6 prerequisite, not solved here.
- **Venue rule (public repo):** no venue name, town, address, domain or house photos anywhere committed. Invite-only content lives in plugin storage and arrives at runtime.
- **Admin sign-ins come from env at config time.** `ORGANIZER_DIDS` (comma-separated) is read in `astro.config.mjs` and never committed; Atmosphere Login admits only those DIDs. Missing values mean an empty list, so only the first admin can sign up, which is EmDash's own default. Guests don't use Atmosphere Login: they sign in through the site's own identity-only OAuth (`emdash/src/lib/guest/`), and the gathering plugin decides what each DID sees. *(Revised during the build: the original plan admitted attendees through `ATTENDEE_DIDS`/`ATTENDEE_HANDLES`; see `emdash/AGENTS.md` "Sign-in".)*
- **Copy stays in `src/lib/content.ts`,** imported through the alias. Don't restate copy in `emdash/`.
- **Svelte 5 runes only,** with DESIGN.md tokens from `src/app.css`. Don't invent tokens.

## File structure

```
emdash/
  AGENTS.md  CLAUDE.md               (existing; updated)
  package.json  pnpm-lock.yaml  tsconfig.json  astro.config.mjs  wrangler.jsonc  .gitignore
  seed/seed.json                     collections: sections (public), updates; site settings
  seed/registration-form.json        (existing)
  src/
    worker.ts                        EmDash worker exports (from the template)
    live.config.ts                   emdash live collection (from the template)
    env.d.ts
    middleware.ts                    returnTo: send a finished atproto sign-in back where it started
    layouts/Base.astro               html shell: EmDashHead/BodyStart/BodyEnd, app.css, fonts
    lib/site-data.ts                 assemble RetreatHome props (public sections/updates + plugin `me`)
    lib/plugin.ts                    call gathering plugin routes from a page (server-side, as the visitor)
    components/SignIn.svelte         handle input → POST /_emdash/api/auth/atproto/login → redirect
    components/Status.svelte         EmDash-native status strip (register / registered / declined / closed / not invited)
    components/RegisterForm.svelte   renders the plugin form definition, posts to plugin `register`
    pages/index.astro                retreat home
    pages/register.astro             registration flow
    pages/updates/[id].astro         update pages (standard.site link target)
```

---

### Task 1: Scaffold the site and boot it

**Files:** create everything under `emdash/` listed above except `lib/*`, `components/*` and the pages after `index.astro` (which starts as a stub). Modify `emdash/AGENTS.md` and `.gitignore.local` (ignore `emdash/node_modules`, `emdash/dist`, `emdash/.astro`, `emdash/.wrangler`).

- [ ] Generate the Cloudflare starter in /tmp (`pnpm create emdash@latest site --template starter --platform cloudflare --pm pnpm --no-install --no-sandboxed-plugins --yes`). Copy `src/worker.ts`, `src/live.config.ts` and `tsconfig.json` into `emdash/`, and drop the blog pages.
- [ ] `astro.config.mjs`:
  - `output: "server"`;
  - `cloudflare()`, `react()`, `svelte()`;
  - `emdash({ database: d1({ binding: "DB", session: "auto" }), storage: r2({ binding: "MEDIA" }), authProviders: [atproto({ allowedDIDs })], plugins: [gatheringPlugin({ siteGuests: true }), comailEmail({ from, categories })] })`;
  - `vite.resolve.alias: { $lib: fileURLToPath(new URL("../src/lib", import.meta.url)) }`;
  - `allowedDIDs` comes from `process.env.ORGANIZER_DIDS`, split on commas, trimmed, empties dropped.
- [ ] `wrangler.jsonc`:
  - `name: "buildtreat-emdash"`;
  - the D1 `DB` binding, the R2 `MEDIA` binding, the EmDashRoom durable object and the template's cron;
  - no `routes`.
- [ ] `seed/seed.json`, collections:
  - **`sections`:** `title` string required, `body` text (markdown), `order` integer, plus drafts and revisions.
  - **`updates`:** `title` string required, `body` text (markdown), `published_at` datetime, plus drafts, revisions and seo.

  Bodies are markdown in a `text` field, rendered by `$lib/markdown/render` (`html: false`). Only public content lives here.
- [ ] `pnpm install && pnpm build` in `emdash/` succeeds. `pnpm dev` serves `/` and `/_emdash/admin`.
- [ ] **Verify the alias:** `index.astro` server-renders `$lib/site/EveningClock.svelte` with no client directive, and the HTML contains its output.
- [ ] Commit `feat(emdash): scaffold the EmDash site in emdash/`.

### Task 2: Layout and the public retreat home

**Files:** `emdash/src/layouts/Base.astro`, `emdash/src/lib/site-data.ts` (+ `site-data.test.ts` with vitest), `emdash/src/pages/index.astro`.

- [ ] Read `src/routes/+page.server.ts`, `src/lib/server/site/page.ts` (`loadSite`) and `RetreatHome.svelte`'s props to get the exact prop shape.
- [ ] `site-data.ts`:
  - `publicSite(sections, updates, now)` maps EmDash entries to the props `RetreatHome` takes for a public viewer: sections with `html` from `renderMarkdown`, visibility `public`, no photos; updates as posts; `phase` from `retreatPhase`; no attendees until plugin Phase 3.
  - It's pure, and unit-tested against fixtures.
- [ ] `index.astro`:
  - load `getEmDashCollection("sections")` and `("updates")`;
  - render `<RetreatHome {...props} />` server-side;
  - hydrate only the interactive islands (nav, sign-in).
- [ ] **Visual parity:** use `node scripts/shot.mjs` against the old (`pnpm dev` at root, `/?as=public`) and new home at 1440 and 393 px, with the same seeded public content. Note any differences in the PR.
- [ ] Commit.

### Task 3: Sign-in and returnTo

**Files:** `emdash/src/components/SignIn.svelte`, `emdash/src/middleware.ts` (+ test).

- [ ] **`SignIn.svelte`:** a handle input (reuse `$lib/auth/HandleTypeahead.svelte` if it has no SvelteKit coupling).
  - Before calling login, set a `returnTo` cookie: same-origin path only, `SameSite=Lax`, `Secure`, short-lived.
  - Then `POST /_emdash/api/auth/atproto/login` with `{ handle }` and `X-EmDash-Request: 1`, and redirect the browser to the returned `url`.
- [ ] **`middleware.ts`:** for the response to `GET /_emdash/api/auth/atproto/callback`, when it's a redirect to `/_emdash/admin`:
  - if the `returnTo` cookie holds a safe path (starts with `/`, not `//`, no backslash, not under `/_emdash`), replace `Location` with it;
  - always clear the cookie.

  This mirrors today's `returnToFix` in `src/hooks.server.ts`, and is the stopgap until the upstream proposal (`docs/upstream/emdash-atproto-visitor-sign-in.md`) lands.
- [ ] **Tests** for the path validator and the rewrite: a safe path, `//evil`, `/\evil`, an absolute URL, `/_emdash/x`, no cookie, and a non-callback route left alone.
- [ ] **Manual check** in dev:
  - seed a Subscriber via the dev bypass path used in the spike;
  - confirm a callback-shaped redirect gets rewritten;
  - real atproto OAuth needs a public URL, which is a Plan 6 check.
- [ ] Commit.

### Task 4: Status strip and the guest's tier

**Files:** `emdash/src/lib/plugin.ts` (+ test), `emdash/src/components/Status.svelte`, and an update to `index.astro`.

- [ ] **`plugin.ts`:** `visitorMe(locals)`.
  - Uses `locals.emdash.handlePluginApiRoute("gathering", "GET", "/me", request, user)`, the runtime path EmDash documents.
  - Returns `null` for anonymous visitors (anonymous requests get no runtime and need none).
  - Maps plugin errors to a "status unavailable" state, failing to the public tier as today.
- [ ] **`Status.svelte`:** today's StatusStrip states, driven by `me`:
  - not signed in;
  - not invited, with the waitlist join form (the waitlist is in the spec; it was left out of the plugin's Phase 1 by mistake and is being added, buildtreat chainlink #165);
  - can register;
  - registered;
  - declined;
  - closed (the gate).

  Copy comes from `content.ts`. Sign out posts to EmDash's logout endpoint (find the exact route in the EmDash source; don't guess).
- [ ] Commit.

### Task 5: Registration flow on the plugin form

**Files:** `emdash/src/components/RegisterForm.svelte` (+ tests for its pure helpers), `emdash/src/pages/register.astro`.

- [ ] Render the active form definition from `me.form.definition`:
  - every field type the seed uses, plus headings;
  - conditional visibility, mirroring `visibleFields` (copy the plugin's semantics, including "a hidden controller hides its dependants");
  - agreements as checkbox plus expandable text;
  - errors under fields from the plugin's `400 { details.errors }`.
- [ ] Submit with `fetch` to `/_emdash/api/plugins/gathering/register`, with `X-EmDash-Request: 1`. The Decline button calls `/decline`.
- [ ] Prefill from `me.registration.answers` when editing.
- [ ] Follow `DESIGN.md` and today's `RegistrationForm.svelte` look.
- [ ] Commit.

### Task 6: Update pages, docs, PR

- [ ] `pages/updates/[id].astro` renders one update; it's the standard.site link target. Wiring `@emdash-cms/plugin-atproto` is Plan 6 (it needs the publisher's credentials).
- [ ] Update `emdash/AGENTS.md`: how to run it, the alias, which components are shared vs replaced, the env vars, and what's waiting on plugin Phase 3.
- [ ] `pnpm check`, `pnpm test`, `pnpm build` at the root (unchanged), and `pnpm build` in `emdash/`.
- [ ] `/code-review`, then the PR, then reply to every PR-Agent finding.

### Task 5a: Private photo proxy (decision: Bryan, 2026-12-06)

**Files:** `emdash/src/pages/media/site/[id].ts` (+ a test of its header and status mapping).

- [ ] `GET /media/site/[id]` calls the gathering plugin's photo route server-side **as the signed-in guest**, through `locals.emdash.handlePluginApiRoute`. That path needs no CSRF header, so plain `<img src>` works.
- [ ] Anonymous requests have no runtime and get `404`, as today's `/media/site/[id]` does for anyone who can't see the section.
- [ ] Stream the bytes with the plugin's `content-type`, and set the site's own `cache-control: private, max-age=300` (the live site's value; it bounds how long a revoked guest keeps a photo), and have sign-out send `Clear-Site-Data: "cache"`. EmDash forces `no-store` only on plugin routes, not on the site's own endpoints.
- [ ] Pass `404` and `403` from the plugin through as `404`, so the endpoint doesn't reveal whether a photo exists.
- [ ] Rejected alternatives:
  - signed URLs: a copied link would work for anyone until it expired, and they need a signing secret and a new public plugin route;
  - fetch + `blob:`: needs JavaScript, can't be cached, and loses lazy loading and `srcset`.

## Waiting on plugin Phase 3

Invited and hidden sections, photos and who's coming. Once those routes exist, extend `site-data.ts` and `scripts/emdash/export.ts` to match.
