# Cutover: buildersretre.at → the EmDash site

The runbook for moving buildersretre.at from the SvelteKit worker
(`atmospheric-builders-retreat`, repo root) to the EmDash worker
(`buildtreat-emdash`, `emdash/`). It was rehearsed end to end on 2026-12-06
(see "Rehearsal" at the end).

**The one rule.** On an empty database, EmDash's setup is open, and the first
allowed Atmosphere sign-in becomes Admin. So the new site must never be
reachable before Bryan is Admin. Everything up to the domain switch runs
on **this machine** (`pnpm cutover:dev`, on 127.0.0.1), against the real
Cloudflare D1 and R2. The worker is deployed only once setup is done.

## What already exists

Created 2026-12-06 and empty, apart from EmDash's schema and seed (78 tables,
the two public collections, **0 users**, setup not complete):

| Resource | Name | Id |
|---|---|---|
| D1 | `buildtreat-emdash` | `52836b10-7fce-4c28-a4d2-bb98710bc400` |
| KV (Astro sessions) | `SESSION` | `f5339bc18bab42e0a91dc843d17a972c` |
| R2 (EmDash media) | `buildtreat-emdash-media` | |
| R2 (invite-only photos) | `buildtreat-site-media` | the live site's bucket, shared |

`emdash/wrangler.jsonc` has the deploy bindings. `emdash/wrangler.cutover.jsonc`
has the same ids, with D1 and both buckets marked `"remote": true`.
`cutover-config.test.ts` keeps the two configs in step.

## Guards

- `astro.config.mjs` refuses to build or run when `ORGANIZER_DIDS` is empty and
  any of these is set: `WORKERS_CI` (Workers Builds), `EMDASH_CUTOVER=1`
  (`pnpm cutover:dev`) or `EMDASH_REQUIRE_ORGANIZERS=1` (`pnpm deploy:site`).
- `workers_dev: false` and `preview_urls: false`: the worker has no public URL
  until the custom domain is attached.

## Decisions for Bryan before the day

1. **How to deploy.** Both plugin repos (`Work-Right/emdash-plugin-gathering`,
   `-comail`) are private git dependencies, and Workers Builds builds only the
   repo root today. Options:
   - **(recommended) a manual `pnpm deploy:site`** from this machine for the
     cutover. Wire up Workers Builds afterwards, with a second trigger rooted
     at `emdash/` and the plugins either public or published.
   - Make the plugin repos public now and add the second Workers Builds
     trigger before the day.
2. **`ORGANIZER_DIDS`.** The comma-separated DIDs allowed into
   `/_emdash/admin`. They are set in the shell for the session and the deploy,
   and never committed.
3. **comail.** The API key and DID to enter in Admin → Plugins → comail (the
   live site's sender, `EMAIL_FROM`).
4. **When.** About an hour, at a quiet time. Organizer edits on the old site
   stop for that hour. Guests can keep using it until the switch: the export
   is taken last, and a count check afterwards catches any stragglers.

## Day-of steps

Run everything from `emdash/` unless a step says otherwise. Keep files that
hold PII or tokens in `/tmp/emdash-cutover/`, never inside the checkout.

### 1. Start the cutover session (this machine)

```sh
cd emdash
mkdir -m 700 -p /tmp/emdash-cutover
ORGANIZER_DIDS=<did>,<did> pnpm cutover:dev
```

**`SITE_MEDIA` is the live site's photo bucket, bound remotely.** The import
writes only photo metadata, but the plugin's photo admin uploads to and
deletes from that bucket. During the session, don't upload or delete
photos: a delete there removes the photo from the live site too. The same
holds after cutover, until the old site is retired: both sites read one
bucket.

Use the real `HOME`: Wrangler's login there is what authorizes the remote
bindings. With `HOME=/tmp/...` it exits with "set a CLOUDFLARE_API_TOKEN".
The session listens on `http://127.0.0.1:4401`. The first boot takes about
a minute.

### 2. Become Admin

Bryan opens `http://127.0.0.1:4401/_emdash/admin` and signs in with Atmosphere
Login as one of the `ORGANIZER_DIDS`. That first sign-in creates the Admin.
Then:
- finish the setup wizard (site title "Atmospheric Builders’ Retreat");
- Admin → Plugins → comail: enter the API key and DID;
- Admin → API tokens: create a token with the **`admin`** scope (plugin
  admin routes require it, and it covers content writes). Save it as
  `/tmp/emdash-cutover/token` (`chmod 600`).

Check: `wrangler d1 execute 52836b10-… --remote --command "SELECT count(*) FROM users"` returns 1.

### 3. Load the registration form

```sh
T=$(cat /tmp/emdash-cutover/token)
P=http://127.0.0.1:4401/_emdash/api/plugins/gathering
jq -n --slurpfile d seed/registration-form.json '{id:null, revision:null, definition:$d[0]}' \
  | curl -sf -H "authorization: Bearer $T" -H 'content-type: application/json' --data @- $P/forms/save \
  | tee /tmp/emdash-cutover/form-save.json | jq '.data.id'
curl -sf -H "authorization: Bearer $T" -H 'content-type: application/json' \
  --data "{\"id\":\"<that id>\"}" $P/forms/activate | jq .success
```

### 4. Freeze, export, import

1. Tell the organizers: no edits on the old `/organizer` from now on.
2. From the repo root:
   ```sh
   node scripts/emdash/export.ts --form-id <form id> --out /tmp/emdash-cutover/import.json
   ```
   Read-only against production D1. It writes mode 0600 and refuses paths
   inside a git checkout.
3. Import:
   ```sh
   curl -sf -H "authorization: Bearer $T" -H 'content-type: application/json' \
     --data @/tmp/emdash-cutover/import.json $P/import > /tmp/emdash-cutover/import-result.json
   jq '.data | del(.notes) ' /tmp/emdash-cutover/import-result.json
   jq '.data.notes' /tmp/emdash-cutover/import-result.json
   ```
   The counts (`invites`, `latePasses`, `registrations`, `waitlist`,
   `sections`, `photos`, `featured`) are rows added. On the first import they
   must match the export (sections count invite-only and hidden rows only). The notes list
   the public sections and updates the plugin skipped; step 5 adds them.

### 5. Recreate the public content

From the repo root:

```sh
node scripts/emdash/public-content.ts --site http://127.0.0.1:4401 --in /tmp/emdash-cutover/import.json --dry-run
node scripts/emdash/public-content.ts --site http://127.0.0.1:4401 --token-file /tmp/emdash-cutover/token --in /tmp/emdash-cutover/import.json
```

It's safe to re-run: published entries with the same title are skipped, and
a draft left by a failed publish gets published. Use the same `admin`-scope
token as for the plugin routes.

### 6. Verify before anyone can see it

- `curl -sf -H "authorization: Bearer $T" -H 'content-type: application/json' --data '{}' $P/registrations/list | jq '.data.counts'`
  matches the old `/organizer`.
- `http://127.0.0.1:4401/` signed out: compare it with the live home at
  393 px and 1440 px. They were pixel-identical in the rehearsal.
- Sign in as a guest (any invited handle you can use) and check the status
  strip and `/register` against the live site.

Then stop the session: `pnpm exec astro dev stop`.

### 7. Deploy (still not reachable)

```sh
ORGANIZER_DIDS=<did>,<did> pnpm deploy:site
```

(Not `pnpm deploy`: that's pnpm's built-in workspace command.) The worker
deploys with no workers.dev or preview URL, so nothing is
public yet.

### 8. Switch the domain

In the Cloudflare dashboard:
1. Workers → `atmospheric-builders-retreat` → Domains: remove
   `buildersretre.at` (and `www`, if it is attached).
2. Workers → `buildtreat-emdash` → Domains: add the same.

The live worker's `wrangler.jsonc` doesn't declare the domain, so a later
deploy of the old site won't take it back.

### 9. After the switch

- Load `https://buildersretre.at/` signed out and signed in. Guests
  have to sign in again: old sessions don't carry over.
- `https://buildersretre.at/_emdash/admin`: Bryan signs in.
- Stragglers: rerun the export to a new file and compare its counts with the
  first. Re-importing the new file adds anything new (invites, late passes,
  registrations), but the import is insert-only: a registration that was
  **edited** on the old site during the window keeps its imported answers.
  Fix those in the plugin admin by hand.
- Send a test broadcast to yourself from the plugin admin (comail).

## Rollback

Move the domain back (step 8 reversed). The old worker and its D1 are never
written by the cutover. Anything guests did on the new site in between
stays in the new D1, to reconcile by hand.

## Cleanup (same day)

- `rm -rf /tmp/emdash-cutover` (export, token, import result).
- Revoke the cutover API token in Admin → API tokens.
- The old worker's D1 stays as the archive of broadcasts and survey
  responses. Don't delete it.
- Later: retire the old worker, add Workers Builds for `emdash/`, and drop
  the "Nothing here is deployed" notes in `emdash/AGENTS.md`.

## Rehearsal (2026-12-06)

A scratch EmDash site on this machine, with local state in
`/tmp/emdash-rehearsal` and a fresh export of production D1:
- form saved and activated;
- import counts matched the export;
- guest states matched the live site;
- the public pages were pixel-identical at 393 px and 1440 px.

Then the cutover mechanism itself: `pnpm cutover:dev` against the real new
D1 and R2. One home-page load applied EmDash's schema and seed. Checked with a
read-only D1 query: 78 tables, 2 collections, 0 users, setup not complete.
Nobody signed in, and no dev bypass was used. The rehearsal's files were
deleted afterwards.
