# emdash/ — the EmDash port of buildersretre.at

The next version of this site runs on [EmDash CMS](https://github.com/emdash-cms/emdash),
with the event logic in the `@work-right/emdash-plugin-gathering` plugin
(`Work-Right/emdash-plugin-gathering`).
- Spec: `docs/superpowers/specs/2026-12-04-emdash-plugin-design.md`.
- Plans: `docs/superpowers/plans/2026-12-04-emdash-gathering-core.md`, then later ones.

**Nothing here is deployed.** Workers Builds builds the repo root, and this
folder is not part of the pnpm workspace (`pnpm-workspace.yaml` lists only
`.`). The live SvelteKit site keeps running from `src/` until cutover, when
this folder's site replaces it.

## What's here

| Path | What |
|---|---|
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

## Known gaps

- **Photos (R2), sections, updates and who's coming** move in later plans
  (plugin Phase 3, then the site port).
- **The survey and its availability data aren't exported.** The survey is
  retired.
- **Organizer edits of declined registrations** currently hit "Required."
  errors in the plugin. Today's form only requires emergency contact and
  travel support on confirmation. The plugin session has the fix.
