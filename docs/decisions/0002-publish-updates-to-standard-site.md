# 0002 — Publish public retreat updates to standard.site

**Status:** Accepted

**Date:** 2026-12-04

## Context

The retreat home's posts stream (organizer-written updates plus picked
Bluesky posts) became the retreat's story page on December 4. Bryan wants
the updates to also be readable across the Atmosphere through
[standard.site](https://standard.site): a `site.standard.publication`
record for the site and a `site.standard.document` record per post, which
readers and indexes (Leaflet, pckt, Standard Search, …) pick up.

standard.site verifies the link between a domain and its records two ways:
`/.well-known/site.standard.publication` returns the publication's AT-URI,
and each document's page carries
`<link rel="site.standard.document" href="at://…">`.

Constraints:
- The organizer's OAuth session is identity-only (`atproto` scope). The
  auth library pins one scope per client, so widening it would change
  every visitor's sign-in.
- Updates have three visibilities. Only public content may become records:
  records are public and permanent in the sense that copies may persist.
- Shipping on retreat day: no D1 migration (prod migrations are a manual
  step).

## Decision

- **Worker-side sync with an app password.** Records are written to the
  repo of `STANDARD_SITE_DID` (Bryan, `did:plc:h3wpawnrlptr4534chevddo6`,
  a wrangler var) using `STANDARD_SITE_APP_PASSWORD` (a secret), the same
  pattern the organizer DM broadcasts use. The PDS comes from the DID
  document (plc.directory), since Bryan's repo is on his own PDS, not
  bsky.social.
- **Deterministic record keys.** The publication's rkey is a fixed TID;
  each document's rkey is a TID derived from the update's row id. Writes are
  idempotent `putRecord`s and nothing about the records is stored in D1.
- **Reconcile, don't track.** `syncStandardSite` puts the publication and
  every public update, then deletes documents *whose `site` is this
  publication* that are no longer public. It runs in the background
  (`waitUntil`) after every save/delete in the retreat console, and on
  demand via "Sync now", which reports the result. Runs can overlap, so
  each one loops: read D1, delete/put what differs from what it knows is in
  the repo, and finish only on a round whose read (taken after its last
  write) needs no writes, up to 4 rounds, then `UNSETTLED`. A later edit
  starts its own sync whose writes land after, so a withdrawn update can't
  be left public by a slower run. A run that errors or gives up at any
  point after signing in fails closed: it withdraws every update that isn't
  publishable at that moment (keys derived from D1, so it works even if the
  repo was never listed) plus any just-deleted update ids. A derived key is
  kept only when `getRecord` affirmatively shows it's absent or belongs to
  another publication; an indeterminate answer (network/server error) is
  treated as ours and withdrawn — privacy over a practically impossible
  key collision.
- **One sign-in per isolate, failures visible.** The app-password session
  is reused in memory for up to an hour (never stored at rest), so a burst
  of saves doesn't hit the PDS's createSession rate limit; an expired token
  re-signs once. Every run records its outcome (code only) in KV, and the
  console's standard.site band calls out a failed last sync ("an update you
  withdrew may still be public there — Sync now"). A failed *sign-in* can't
  withdraw anything, so it relies on that warning.
- **Per-update pages.** `/updates/[id]` is each document's canonical URL
  (`path`), carrying the verification link for public updates. It honours
  the same visibility tiers as `/`.
- **No `content` union entry.** standard.site leaves the content format
  open and no markdown type is standard; documents carry `textContent`,
  `description`, and the canonical URL.

## Consequences

- Publishing is off until the app password secret is set; the well-known
  endpoint 404s until then.
- Changing an update to invited or hidden, or deleting it, withdraws its
  document on the next sync. Copies already indexed elsewhere may remain.
- Moving the records to another DID means changing the var; the next sync
  creates records there, and the old repo's records need deleting by hand.
- Bryan's repo holds other publications; the sync never touches documents
  that point at a different publication.
