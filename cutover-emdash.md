# Cutover: buildersretre.at → the EmDash site

The runbook for moving buildersretre.at from the SvelteKit worker
(`atmospheric-builders-retreat`, repo root) to the EmDash worker
(`buildtreat-emdash`, `emdash/`). It was rehearsed and then **run on
2026-12-06**: see "Cutover log" at the end. Keep it for a re-run (a fresh
database, a second site).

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
# Plugin secrets (comail's key) are encrypted with EMDASH_ENCRYPTION_KEY; without
# it, saving them fails ("plugin secret settings require EMDASH_ENCRYPTION_KEY").
(umask 077; pnpm exec emdash secrets generate --write=/tmp/emdash-cutover/secrets.env >/dev/null)
ln -s /tmp/emdash-cutover/secrets.env .dev.vars   # gitignored; the key stays in /tmp
ORGANIZER_DIDS=<did>,<did> pnpm cutover:dev
```

Save the key in a password manager. The deploy uploads the same one (step
7), and losing it means re-entering every plugin secret.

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
ORGANIZER_DIDS=<did>,<did> pnpm deploy:site --secrets-file /tmp/emdash-cutover/secrets.env
```

`--secrets-file` uploads `EMDASH_ENCRYPTION_KEY` as a secret with this
version. Later deploys keep it, so they don't need the flag.

(Not `pnpm deploy`: that's pnpm's built-in workspace command.) The worker
deploys with no workers.dev or preview URL, so nothing is
public yet.

### 8. Switch the domain

One API call moves the hostname. `cf` has no Workers custom-domain command,
so use Wrangler's OAuth token without printing it:

```sh
TOK=$(pnpm exec wrangler auth token | tail -1); A=<account id>
curl -s -H "Authorization: Bearer $TOK" https://api.cloudflare.com/client/v4/accounts/$A/workers/domains   # current attachment + zone_id
curl -s -X PUT -H "Authorization: Bearer $TOK" -H 'content-type: application/json' \
  https://api.cloudflare.com/client/v4/accounts/$A/workers/domains \
  --data '{"hostname":"buildersretre.at","service":"buildtreat-emdash","zone_id":"<zone id>","environment":"production","override_existing_origin":true}'
```

Only the apex is attached; there is no `www` custom domain.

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

Move the domain back: step 8's `PUT` with `"service":"atmospheric-builders-retreat"`. The old worker and its D1 are never
written by the cutover. Anything guests did on the new site in between
stays in the new D1, to reconcile by hand.

## Cleanup (same day)

- `rm emdash/.dev.vars` (the symlink) and `rm -rf /tmp/emdash-cutover`
  (export, token, key file, import result).
- Revoke the cutover API token in Admin → API tokens, or with
  `DELETE /_emdash/api/admin/api-tokens/<id>`.
- The old worker's D1 stays as the archive of broadcasts and survey
  responses. Don't delete it.
- Later: retire the old worker and add Workers Builds for `emdash/`.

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

## Cutover log (2026-12-06)

- **Admin:** Bryan's DID was the only `ORGANIZER_DIDS` entry. He became Admin
  in the local session; the database then held 1 user (role 50), with setup
  complete.
- **Encryption key:** saving comail's key failed without
  `EMDASH_ENCRYPTION_KEY`. Fixed as in step 1, and the key is saved in
  Bryan's password manager.
- **Import:** the form was saved and activated. The import added 22 invites,
  4 late passes, 17 registrations (16 confirmed, 1 declined) and 5
  invite-only or hidden sections. The 2 public sections were recreated in
  EmDash. `registrations/list` counts matched the export.
- **Home page:** signed out, it matched the live page at 393 px and
  1440 px, with the same layout and content. The pixel diff wasn't zero (it
  differed on every row, with no layout shift), unlike the rehearsal.
- **Deploy and switch:** the worker was deployed with the key, and the domain
  moved by API. Smoke test: `/` 200, `/oauth/client-metadata.json` 200
  (client id on the real domain), `/_emdash/admin` → login, `/attendee` →
  `/?signin`.
- **Stragglers:** none. The old D1 still had 22 / 4 / 17, and no
  registration had been updated since Dec 2.
- **Cleanup:** the token was revoked (it now gets 401), and the cutover files
  were deleted.
