<!--
DRAFT for Bryan. Do not open it as an agent.

EmDash's AI policy (AI_POLICY.md) says agents must not open design pull
requests, and that a human reviews, edits, discloses the AI assistance, and
opens the design pull request by hand.

To post it:
- copy this file, minus this comment, to `proposals/atproto-visitor-sign-in.md`
  in a fork of emdash-cms/emdash;
- open a PR titled "design: Let site visitors sign in with Atmosphere Login",
  using `.github/PULL_REQUEST_TEMPLATE/design.md`;
- fill in the AI disclosure: Claude (Opus 5.5) drafted it.

This change touches a security default (who may self-sign-up), so a Maintainer
may ask for an RFC instead of a feature plan. In that case, start an Ideas
Discussion with §Problem.

Evidence comes from a local spike on emdash 1.7.0 (`packages/auth-atproto/src/routes/callback.ts`
@ 3586a70).
-->
---
title: Let site visitors sign in with Atmosphere Login
type: feature-plan
status: proposed
authors:
  - Bryan Guffey (@musicjunkieg)
discussion: null
created: 2026-12-04
---

# Let site visitors sign in with Atmosphere Login

## Problem and user case

Atmosphere Login (`@emdash-cms/auth-atproto`) works well for staff. It works
less well for the other people it already assigns a role to: Subscribers, the
people "member-only published content" is for. Two things get in the way when
a site wants its visitors to sign in with their atproto account.

1. **Self-signup can't be opened.** After the first admin, `callback.ts`
   admits a new account only when it matches `allowedDIDs` or
   `allowedHandles`. With neither set, `findOrCreateOAuthUser` is denied. A
   handle pattern is either an exact handle or `*.suffix`, so there's no way
   to say "any atproto account". Both lists live in `astro.config.mjs`, so
   they can't grow at runtime either.
2. **Every sign-in lands in the admin.** The callback always redirects to
   `/_emdash/admin`. A visitor who clicked "Sign in" on an event page ends up
   on an admin dashboard they can't use, instead of back on the page they came
   from.
3. **Sign-in asks for far more than identity.** The client always requests
   `scope: "atproto transition:generic"` (`oauth-client.ts`,
   `routes/client-metadata.ts`). The PDS consent screen therefore asks a
   visitor to grant broad account access just to prove who they are, even
   though the callback uses only the DID and profile and stores no tokens.
   For a public sign-in button, that consent screen is a real trust barrier.

We hit all three while moving an invite-only event site (an atproto builders'
retreat) to EmDash. Visitors sign in with their atproto account, and a native
plugin decides what each person may see by their DID. Today we work around (1)
with a static `allowedDIDs` list of attendees and (2) with site middleware
that rewrites the callback's redirect. Both workarounds are fragile. There's no
workaround for (3); our current site asks only for `atproto`.

## Proposed behavior

Three new options for `atproto()`:

```ts
atproto({
	openSignup: true,      // any atproto account may create a user at defaultRole
	defaultRole: 10,       // unchanged: Subscriber
	identityOnly: true,    // request scope "atproto" only
});
```

- **`openSignup`** (default `false`): when it's `true`, a new atproto account
  that matches no allowlist is still created, at `defaultRole`. The allowlists
  keep their meaning when they're set:
  - with `openSignup: true` *and* allowlists, a matching account gets
    `defaultRole` as today;
  - a non-matching account also gets `defaultRole`. The lists become
    documentation of intent, not a gate. That combination would be confusing,
    so config validation warns about it.
- **Return to the starting page.** `POST /_emdash/api/auth/atproto/login`
  accepts an optional `returnTo` path:
  - It must be a same-origin, root-relative path, checked with the existing
    `isSafeRedirect`.
  - It's saved with the pending OAuth state on the server and never read back
    from the callback's query string.
  - After a successful callback, the user goes to `returnTo` when it is set
    and still safe; otherwise to `/_emdash/admin` as today.
  - Failed callbacks keep redirecting to the admin login page with an error.
- **`identityOnly`** (default `false`, so today's behavior is unchanged): when
  it's `true`, the client and the client metadata request `scope: "atproto"`
  only. Sign-in needs nothing more: the callback reads the DID and resolves
  the profile publicly. A site that later wants repo access can leave it off.

Worked example: a visitor on `/event/register` clicks "Sign in". The site's
button posts `{ handle, returnTo: "/event/register" }`. They approve on their
PDS and come back signed in as a Subscriber on `/event/register`.

## Goals

- A site can let any atproto account sign in as `defaultRole` with one option.
- A visitor returns to the page where they started sign-in.
- A site can make sign-in ask for identity only.
- Defaults don't change: existing configs behave exactly as before.

## Non-goals

- Exposing the linked atproto DID on the plugin `UserInfo`. That changes the
  plugin surface, so it belongs in its own proposal.
- A visitor-facing sign-in UI component.
- Allowlists that can change at runtime.
- Changing which role the first user gets: still Admin.

## Interfaces and compatibility

- New optional config: `openSignup?: boolean` and `identityOnly?: boolean` on
  `AtprotoAuthConfig`.
- With `identityOnly`, `/.well-known/atproto-client-metadata.json` advertises
  `scope: "atproto"`, so authorization servers don't offer more than that.
- New optional body field: `returnTo?: string` on `atprotoLoginBody`.
- The pending-state record gains an optional `returnTo`. State records are
  short-lived, so no migration is needed.
- No change when neither option is used.

## Errors and edge cases

- An unsafe `returnTo` (absolute URL, protocol-relative `//host`, backslash
  tricks, a non-path value) gets a 400 from the login route, so it's never
  saved.
- An expired or missing state behaves as today (a callback error).
  `returnTo` is not used.
- A disabled user still gets `account_disabled` no matter what `returnTo` is.
- `openSignup` with `defaultRole` above Subscriber logs a startup warning,
  since anyone could become a Contributor or more.

## Verification

- Unit tests in `packages/auth-atproto/tests`:
  - with `openSignup` off, an unlisted DID is denied (as today);
  - with it on, an unlisted DID is created at `defaultRole`;
  - first-user Admin behavior is unchanged;
  - `returnTo` is accepted when safe and rejected when unsafe;
  - the callback redirects to the stored `returnTo`;
  - a callback with a tampered query string can't inject `returnTo`;
  - with `identityOnly`, both the authorize request and the client metadata
    carry `scope: "atproto"`, and without it they're unchanged.
- Manual: a demo site with `openSignup: true`. Sign in from a public page and
  land back on it as a Subscriber.
