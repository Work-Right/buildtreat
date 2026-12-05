# emdash-plugin-gathering — Phase 1 core implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A native EmDash plugin package that provides invite gating (allowlist + late passes, DID-pinned), an organizer-editable registration form engine, DID-keyed registrations with a deadline gate, a CSV export and a buildtreat data import, all exposed as plugin routes.

**Architecture:** All logic is pure TypeScript over EmDash's `StorageCollection` interface, so it runs under vitest against an in-memory fake that mirrors the documented semantics. `src/index.ts` wires the modules into a `definePlugin()` with zod-validated routes:
- visitor routes use `permission: "content:read"`, which gives `ctx.user` for signed-in Subscribers;
- organizer routes use the default, `plugins:manage`, so they are admin-only.

**Tech Stack:** TypeScript 6, emdash 1.7.x (peer), `astro/zod` (zod 4), vitest 4, pnpm.

Spec: `docs/superpowers/specs/2026-12-04-emdash-plugin-design.md` (buildtreat repo, PR #66).

## Global Constraints

- New repo `Work-Right/emdash-plugin-gathering`, created **private** and made public when we publish it to the registry. pnpm only, and commit `pnpm-lock.yaml` with every `package.json` change.
- Native plugin only (`definePlugin` from `emdash`). No sandboxed manifest.
- **Every identity decision is keyed by DID.** Handles are normalized once (`replace(/^@/, "").toLowerCase()`) at the write site.
- **Visitor DIDs come only from `didFromUser(ctx.user)`.** Nothing in a request body or query is trusted as identity.
- Organizer routes: default permission (`plugins:manage`). Visitor routes: `permission: "content:read"`. No `public: true` routes in Phase 1.
- Error responses throw `PluginRouteError` (`badRequest` / `unauthorized` / `forbidden` / `notFound` / `conflict`). Never return error objects as success.
- **No retreat-specific copy, dates, places or DIDs in this repo.** The buildersretre.at form definition and content belong to the site repo. The venue never appears anywhere.
- CSV cells starting with `= + - @ \t \r` get a leading apostrophe.
- Soft cap of 400 lines per file.
- Conventional commits, ending with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## File structure

```
emdash-plugin-gathering/
  package.json  tsconfig.json  vitest.config.ts  README.md  LICENSE (MIT)  .gitignore
  src/
    index.ts              descriptor gatheringPlugin() + createPlugin() (default export) + routes
    storage.ts            STORAGE config + record types (Invite, StoredForm, Registration)
    identity.ts           didFromUser, normalizeHandle, isDid, viewerTier
    invites.ts            addInvites, removeInvite, listInvites, matchInvite (DID pinning)
    appview.ts            verifiedHandleFor(http, did)
    gate.ts               registrationGate
    forms/types.ts        FormDefinition, FormField, FieldType, FieldCondition, AnswerValue
    forms/schema.ts       formDefinitionSchema (zod) + parseFormDefinition
    forms/conditions.ts   isFieldVisible, visibleFields
    forms/validate.ts     validateAnswers
    forms/store.ts        saveForm, getForm, getActiveForm, activateForm, listForms
    registrations.ts      confirmRegistration, declineRegistration, editRegistration, listRegistrations
    csv.ts                toCsv, registrationsCsv
    import.ts             importBuildtreat (allowlist, late passes, registrations → collections)
    routes/visitor.ts     me, register, decline handlers
    routes/admin.ts       invites/forms/registrations/export/import handlers
  tests/
    fake-storage.ts  fake-storage.test.ts  identity.test.ts  invites.test.ts  gate.test.ts
    forms-schema.test.ts  forms-validate.test.ts  forms-store.test.ts  registrations.test.ts
    csv.test.ts  import.test.ts  routes-visitor.test.ts  routes-admin.test.ts  fixtures.ts
```

---

### Task 1: Repo scaffold + in-memory StorageCollection fake

**Files:**
- Create: `package.json`, `tsconfig.json`, `vitest.config.ts`, `.gitignore`, `LICENSE`, `README.md`
- Create: `tests/fake-storage.ts`
- Test: `tests/fake-storage.test.ts`

**Interfaces:**
- Produces: `createFakeCollection<T>(): StorageCollection<T>`, which supports `get`, `put`, `delete`, `exists`, `getMany`, `putMany`, `deleteMany`, `query` (equality, `in`, range, `startsWith`, `null`, `orderBy`, `limit` (default 50, max 100), opaque `cursor`), `count`, `getVersioned`, `compareAndSet`, `compareAndDelete`, and `updateIf` (`set` + `delta`).
- Produces: `fakeCtx(opts)` lives in `tests/fixtures.ts` (Task 9).

- [ ] **Step 1:** Create the repo: `gh repo create Work-Right/emdash-plugin-gathering --private --clone` under `~/Code/`.
- [ ] **Step 2: `package.json`**

```json
{
  "name": "@work-right/emdash-plugin-gathering",
  "version": "0.1.0",
  "description": "Invite-only gatherings for EmDash: atproto-keyed invites, a registration form builder, broadcasts",
  "type": "module",
  "main": "src/index.ts",
  "exports": { ".": "./src/index.ts" },
  "files": ["src"],
  "license": "MIT",
  "scripts": { "test": "vitest run", "typecheck": "tsc --noEmit" },
  "peerDependencies": { "emdash": ">=1.7.0", "astro": ">=7.0.0" },
  "devDependencies": { "emdash": "^1.7.0", "astro": "^7.4.14", "typescript": "^6.0.3", "vitest": "^4.1.10", "@types/node": "^26.6.6" }
}
```

- [ ] **Step 3: `tsconfig.json`**: `{"compilerOptions":{"target":"ES2023","module":"ESNext","moduleResolution":"Bundler","strict":true,"noUncheckedIndexedAccess":true,"skipLibCheck":true,"types":["node"],"verbatimModuleSyntax":true,"noEmit":true},"include":["src","tests"]}`
- [ ] **Step 4: `vitest.config.ts`**: `import { defineConfig } from "vitest/config"; export default defineConfig({ test: { environment: "node", include: ["tests/**/*.test.ts"] } });`
- [ ] **Step 5: Write the failing test**, `tests/fake-storage.test.ts`. It covers:
  - put/get round trip;
  - query by equality with `orderBy` desc;
  - `limit` + `cursor` paging across 3 pages;
  - `in` filter;
  - `null` matches a missing field;
  - `compareAndSet(id, null, …)` creates only when absent and a stale revision returns `{applied:false}`;
  - `updateIf` with a guard that fails returns `{applied:false}` and doesn't change the stored value;
  - `count(where)`.

  (Code is in the repo. Each case is 4–8 lines of `expect`.)
- [ ] **Step 6:** Run `pnpm vitest run tests/fake-storage.test.ts`. Expect a FAIL: module not found.
- [ ] **Step 7: Implement `tests/fake-storage.ts`.**
  - Store as a `Map<string, {data, revision, createdAt}>` with a monotonically increasing revision counter.
  - `query` filters with `matches(where)`, sorts by `orderBy` (or `createdAt`, then id), and pages with `cursor` = base64 of the offset.
  - `limit` is clamped to the range 1..100.
- [ ] **Step 8:** Run the tests. Expect PASS.
- [ ] **Step 9: Commit:** `chore: scaffold emdash-plugin-gathering with in-memory storage fake`

### Task 2: Identity + appview handle verification

**Files:** Create `src/identity.ts`, `src/appview.ts`. Test `tests/identity.test.ts`.

**Interfaces:**
- Produces:
  - `normalizeHandle(h: string): string`
  - `isDid(s: string): boolean`
  - `didFromUser(user: { email: string } | null | undefined): string | null`
  - `type Tier = "organizer" | "invited" | "public"`
  - `viewerTier(role: number | null, invited: boolean): Tier`, where role ≥ 40 means organizer
- Produces: `verifiedHandleFor(http: { fetch(url: string): Promise<Response> } | undefined, did: string): Promise<string | null>`. It fetches `https://public.api.bsky.app/xrpc/app.bsky.actor.getProfile?actor=<did>` and returns the lowercased `handle`, or `null` on a non-200 response, a missing handle, `handle.invalid`, or a network error.

```ts
// src/identity.ts
const SYNTHETIC = /^did-(plc|web)-(.+)@atproto\.invalid$/;
export function normalizeHandle(h: string): string { return h.trim().replace(/^@/, "").toLowerCase(); }
export function isDid(s: string): boolean { return /^did:(plc|web):[a-z0-9._:%-]+$/i.test(s); }
/** Atmosphere Login stores atproto users with email `did-<method>-<id>@atproto.invalid` (callback.ts). */
export function didFromUser(user: { email: string } | null | undefined): string | null {
  const m = user ? SYNTHETIC.exec(user.email) : null;
  if (!m) return null;
  // ':' and '-' both became '-'. did:plc ids are base32 (no '-'), so they round-trip.
  // A did:web id containing '-' is ambiguous: refuse it rather than guess.
  if (m[1] === "plc") return /^[a-z2-7]+$/i.test(m[2]!) ? `did:plc:${m[2]}` : null;
  if (m[2]!.includes("-")) return null;
  const did = `did:web:${m[2]}`;
  return isDid(did) ? did : null;
}
export type Tier = "organizer" | "invited" | "public";
export const EDITOR_ROLE = 40;
export function viewerTier(role: number | null, invited: boolean): Tier {
  if (role !== null && role >= EDITOR_ROLE) return "organizer";
  return invited ? "invited" : "public";
}
```

**did:web note (in the code comment and the README):** the synthetic email replaces every `:` with `-`, so a did:web containing `-` can't be recovered exactly. For Phase 1 we document "did:plc only for visitors" and reject an ambiguous did:web. Implement it as: for `web`, return `null` when the id contains `-`.

Tests:
- `didFromUser({email:"did-plc-abc123@atproto.invalid"})` gives `"did:plc:abc123"`;
- a passkey user's real email gives `null`;
- `null` gives `null`;
- a did:web without `-` (`did-web-example.com@…`) gives `"did:web:example.com"`;
- a did:web with `-` gives `null`;
- the `viewerTier` matrix;
- `verifiedHandleFor` with a stub http, for 200 + handle, 404, `handle.invalid`, and a thrown error.

- [ ] Write the tests, see them fail, implement, see them pass, then commit `feat: identity helpers and appview handle verification`.

### Task 3: Invites (allowlist + late passes) with DID pinning

**Files:** Create `src/storage.ts` (Invite part) and `src/invites.ts`. Test `tests/invites.test.ts`.

**Interfaces:**
- `storage.ts`:
  ```ts
  export type InviteKind = "allow" | "latePass";
  export interface Invite {
    kind: InviteKind;
    handle: string | null;
    did: string | null;
    createdAt: string;
  }
  ```
- `STORAGE` collections:
  - `invites: { indexes: ["kind", "did", "handle"] }`
  - `forms: { indexes: ["status", "updatedAt"], uniqueIndexes: ["slug"] }`
  - `registrations: { indexes: ["status", "formId", "updatedAt"] }`
- `inviteId(kind, key)` returns `` `${kind}:${key}` ``, where key is the normalized handle or the DID.
- `addInvites(coll, kind, entries: string[], now): Promise<{added: string[]; skipped: string[]}>`
  - Each entry is a handle or a DID.
  - Blanks and duplicates are skipped.
  - Handles are validated with `/^[a-z0-9][a-z0-9.-]*\.[a-z]{2,}$/`.
  - Uses `compareAndSet(id, null, …)`, so existing rows are skipped, not overwritten.
- `removeInvite(coll, id): Promise<boolean>`
- `listInvites(coll, kind): Promise<Array<{id: string; invite: Invite}>>` pages through everything.
- `matchInvite(coll, kind, who: {did: string; verifiedHandle: string | null}): Promise<boolean>`
  - First: a query with `{kind, did}` that finds a row means a match.
  - Else, when `verifiedHandle` is set: query `{kind, handle: verifiedHandle}`.
  - If that row's `did === null`, pin it with `updateIf(id, {where: {did: null}, set: {did}})`. If the pin applied, it's a match.
  - If the pin didn't apply (another sign-in won the race), re-read the row and match **only** when `row.did === who.did`. A row pinned to any other DID never matches.
  - If `row.did === who.did`, it's a match.
  - Otherwise (the handle is pinned to a different DID) there's no match.

Tests:
- adding handles and DIDs (normalization, `@` stripping, invalid entries skipped, duplicate skipped);
- match by DID;
- match by handle pins the DID, and a later lookup by DID alone matches;
- a handle pinned to another DID gives `false`;
- `verifiedHandle` null + no DID row gives `false`;
- a late pass is independent from allow.

- [ ] TDD cycle as above. Commit `feat: DID-pinned invites and late passes`.

### Task 4: Registration deadline gate

**Files:** Create `src/gate.ts`. Test `tests/gate.test.ts`.

**Interfaces:**
- `registrationGate({ deadline: string | null; now: Date; latePass: boolean }): { open: boolean; closesAt: string | null; reason: "open" | "latePass" | "closed" }`
- Fails open: a null or unparsable deadline gives `open: true, reason: "open", closesAt: null`.
- If `now <= deadline` the result is open.
- If the deadline has passed and `latePass` is true, it's open with reason `latePass`.
- Otherwise it's closed.

Tests: the four branches plus an unparsable deadline. TDD, then commit `feat: registration deadline gate with late-pass override`.

### Task 5: Form definitions: types, schema, conditions

**Files:** Create `src/forms/types.ts`, `src/forms/schema.ts`, `src/forms/conditions.ts`. Tests: `tests/forms-schema.test.ts`.

**Interfaces** (`types.ts`, field-compatible with `@emdash-cms/plugin-forms` `types.ts`, MIT):

```ts
export type FieldType = "text" | "email" | "textarea" | "number" | "tel" | "url" | "date"
  | "select" | "radio" | "checkbox" | "checkbox-group" | "hidden" | "agreement" | "heading";
export interface FieldOption { label: string; value: string }
export interface FieldCondition { field: string; op: "eq" | "neq" | "filled" | "empty"; value?: string }
export interface FieldValidation { minLength?: number; maxLength?: number; min?: number; max?: number }
export interface AgreementDoc { title: string; body: string; version: string }
export interface FormField {
  id: string; type: FieldType; label: string; name: string; placeholder?: string; helpText?: string;
  required: boolean; validation?: FieldValidation; options?: FieldOption[]; defaultValue?: string;
  width: "full" | "half"; condition?: FieldCondition; agreement?: AgreementDoc;
}
export interface FormPage { title?: string; fields: FormField[] }
export interface FormSettings { deadline: string | null; submitLabel: string; confirmationMessage: string; declineLabel: string }
export interface FormDefinition { name: string; slug: string; pages: FormPage[]; settings: FormSettings }
export type AnswerValue = string | number | boolean | string[] | null;
export type Answers = Record<string, AnswerValue>;
```

`heading` is a display-only field: it has no answer and is skipped by validation and CSV. `file` is excluded in v1 because registrations don't take uploads.

`schema.ts` exports `formDefinitionSchema` (zod from `astro/zod`) and `parseFormDefinition(input: unknown): FormDefinition`, which throws `PluginRouteError.badRequest` with zod issues. Rules:
- `name` matches `/^[a-z][a-z0-9_]{0,63}$/` and is unique across all pages;
- `slug` matches `/^[a-z0-9-]{1,64}$/`;
- `select`, `radio` and `checkbox-group` need ≥1 option, with unique values;
- `agreement` needs `agreement` with a non-empty title, body ≤ 20,000 chars and version ≤ 64;
- a `condition.field` must name a field that appears **earlier** in page order, which blocks cycles;
- no `validation.pattern`: the validation object is strict, so a posted `pattern` is a 400 (organizer regexes would run on visitor input; see the execution notes);
- ≤ 20 pages and ≤ 200 fields total;
- `settings.deadline` is null or an ISO date-time.

`conditions.ts`:

```ts
import type { Answers, FormDefinition, FormField } from "./types.js";
function filled(v: unknown): boolean {
  return !(v === null || v === undefined || v === "" || v === false || (Array.isArray(v) && v.length === 0));
}
export function isFieldVisible(field: FormField, answers: Answers): boolean {
  const c = field.condition; if (!c) return true;
  const v = answers[c.field];
  switch (c.op) {
    case "filled": return filled(v);
    case "empty": return !filled(v);
    case "eq": return Array.isArray(v) ? v.includes(c.value ?? "") : String(v ?? "") === (c.value ?? "");
    case "neq": return Array.isArray(v) ? !v.includes(c.value ?? "") : String(v ?? "") !== (c.value ?? "");
  }
}
export function allFields(form: FormDefinition): FormField[] { return form.pages.flatMap((p) => p.fields); }
/** Fields visible given answers, evaluated in order so a hidden controller hides its dependants. */
export function visibleFields(form: FormDefinition, answers: Answers): FormField[] {
  const visible: FormField[] = []; const seen: Answers = {};
  for (const f of allFields(form)) {
    if (isFieldVisible(f, seen)) { visible.push(f); seen[f.name] = answers[f.name] ?? null; }
  }
  return visible;
}
```

Tests:
- a valid definition parses;
- each rule violation is rejected, with a test per rule;
- a forward-referencing condition is rejected;
- `visibleFields` handles chained conditions, where A hides B and so also hides C, which depends on B.

TDD, then commit `feat: form definition schema and conditional visibility`.

### Task 6: Answer validation

**Files:** Create `src/forms/validate.ts`. Test `tests/forms-validate.test.ts`.

**Interfaces:**
- `validateAnswers(form: FormDefinition, raw: Record<string, unknown>, opts?: { skipAgreements?: boolean }): { answers: Answers; agreements: Record<string, string>; errors: Record<string, string> }`

Coercion by type:

| Field type | Coerced to |
|---|---|
| `text` / `tel` / `hidden` / `select` / `radio` / `date` / `email` / `url` | trimmed string, capped at 320 chars; `""` becomes `null` |
| `textarea` | trimmed string, capped at 2000 chars |
| `number` | finite number, or `null` |
| `checkbox` / `agreement` | `true` when the raw value is `true` / `"on"` / `"true"` / `"1"` |
| `checkbox-group` | string array filtered to option values, de-duplicated |

Rules:
- Only `visibleFields(form, coerced)` are validated and kept. Hidden fields' values are dropped.
- `required` fails on an empty value. For `checkbox` and `agreement`, required means `true`.
- `email`: `/^[^\s@]+@[^\s@]+\.[^\s@]+$/`.
- `url`: only `https:` and `http:` URLs (checked with `URL.canParse`).
- `date`: `/^\d{4}-\d{2}-\d{2}$/`.
- `select` / `radio`: the value must be one of the options.
- `validation.minLength` / `maxLength` / `min` / `max` are applied. There is no regex rule.
- Agreements: each accepted `agreement` field records `agreements[field.name] = field.agreement.version` and is **not** copied into `answers`.
- With `skipAgreements`, agreement fields are neither required nor recorded. Organizer edits use this.
- Error messages are short, human sentences ("Required.", "Enter a valid email.", "Choose one of the listed options.").

Tests:
- one test per type's coercion;
- required handling;
- a hidden required field doesn't error and is dropped;
- unknown keys in `raw` are ignored;
- an agreement records its version and stays out of `answers`;
- `skipAgreements`;
- length and range rules.

TDD, then commit `feat: validate and coerce registration answers`.

### Task 7: Form store (versioned definitions, one active form)

**Files:** Create `src/forms/store.ts`. Extend `src/storage.ts` with `StoredForm`. Test `tests/forms-store.test.ts`.

**Interfaces:**
- `interface StoredForm extends FormDefinition { status: "draft" | "active" | "closed"; version: number; createdAt: string; updatedAt: string }`
- `saveForm(coll, id: string | null, def: FormDefinition, now, expectedRevision?: string | null): Promise<{ id: string; revision: string }>`
  - A new form gets id `crypto.randomUUID()`, `status: "draft"` and `version: 1`.
  - An update keeps `status` and bumps `version`.
  - Uses `compareAndSet`. A stale revision throws `PluginRouteError.conflict("This form changed since you opened it.")`.
  - A slug unique-index violation becomes `conflict("Slug already in use.")`.
- `getForm(coll, id): Promise<{ id: string; form: StoredForm; revision: string } | null>`
- `listForms(coll): Promise<Array<{ id: string; form: StoredForm }>>`
- `activateForm(coll, kv, id, now)`
  - Sets the target `status: "active"`, sets the previous active form to `"closed"`, and stores `state:activeFormId` in kv.
  - Throws `notFound` for an unknown id.
- `getActiveForm(coll, kv): Promise<{ id: string; form: StoredForm } | null>` reads `state:activeFormId`.

Tests:
- create, then update bumps the version;
- a stale revision gives a conflict;
- activate closes the previous form;
- `getActiveForm` returns null before any activation.

TDD, then commit `feat: versioned form store with a single active registration form`.

### Task 8: Registrations

**Files:** Create `src/registrations.ts`, extend `src/storage.ts` with `Registration`. Test `tests/registrations.test.ts`.

**Interfaces:**

```ts
export interface Registration {
  did: string; handle: string | null; formId: string; formVersion: number;
  status: "confirmed" | "declined"; answers: Answers; agreements: Record<string, string>;
  agreedAt: string | null; createdAt: string; updatedAt: string;
}
```

- `confirmRegistration(coll, { did, handle, formId, form: StoredForm, raw, now }): Promise<{ ok: true; registration: Registration } | { ok: false; errors: Record<string, string> }>`
  - Validates with `validateAnswers`.
  - On success, upserts by id = DID.
  - Keeps `createdAt`.
  - Sets `agreedAt = now` whenever the agreements map changes, otherwise keeps it.
- `declineRegistration(coll, { did, handle, formId, formVersion, now }): Promise<Registration>`
  - Sets `status: "declined"` and keeps any existing answers and agreements.
- `editRegistration(coll, { did, form, raw, now }): Promise<{ ok: true; registration: Registration } | { ok: false; errors }>`
  - Organizer edit, using `skipAgreements: true`.
  - **Never changes `status`, `agreements` or `agreedAt`.**
  - Throws `notFound` when the row is missing.
- `getRegistration(coll, did)`
- `listRegistrations(coll, formId): Promise<Registration[]>` pages through everything.
- `registrationCounts(regs): { confirmed: number; declined: number }`

Tests:
- confirm stores answers and agreements;
- re-confirm edits in place and keeps `createdAt`;
- a validation failure writes nothing;
- decline after confirm keeps the answers;
- an organizer edit can't touch status or agreements, even when `raw` contains agreement keys;
- edit on a missing row gives `notFound`.

TDD, then commit `feat: DID-keyed registrations with organizer edits`.

### Task 9: CSV export

**Files:** Create `src/csv.ts`. Test `tests/csv.test.ts`.

**Interfaces:**
- `toCsv(rows: (string | number | null)[][]): string` is a straight port of buildtreat `src/lib/server/organizer/csv.ts` `field()`/`toCsv`: RFC 4180 quoting, a formula guard on `^[=+\-@\t\r]`, CRLF line endings.
- `registrationsCsv(form: FormDefinition, regs: Registration[]): string`
  - Columns: `handle, did, status`, then every non-`heading`, non-`agreement` field `name` in page order, then `agreement:<name>` per agreement field (the version agreed, or empty), then `agreed_at, updated_at`.
  - Arrays are joined with `"; "`, booleans become `yes`/`no`, `null` becomes an empty cell.

Tests:
- port the buildtreat `csv.test.ts` escaping and formula cases;
- dynamic columns follow the definition order;
- a field added after a registration shows an empty cell.

TDD, then commit `feat: registrations CSV with dynamic columns`.

### Task 10: Route handlers + plugin wiring

**Files:** Create `src/routes/visitor.ts`, `src/routes/admin.ts`, `src/index.ts`, `tests/fixtures.ts`. Tests `tests/routes-visitor.test.ts`, `tests/routes-admin.test.ts`.

**Interfaces:**
- `tests/fixtures.ts` exports `fakeCtx({ user?, input?, httpHandles? })`, which returns an object typed `never`. It has:
  - `storage` (three fake collections);
  - `kv`, a Map-backed `get`/`set`/`delete`;
  - `http.fetch`, stubbed from a DID→handle map;
  - `log` (no-op);
  - `user` and `input`;
  - `request`, a `new Request("https://site.test/_emdash/api/plugins/gathering/x")`.
- Visitor handlers (`routes/visitor.ts`). `requireVisitor(ctx)` returns `{did}` or throws `unauthorized("Sign in with your atproto account.")`.
  - `meHandler(ctx)` returns `{ did, handle, tier, invited, latePass, gate, form: {id, definition} | null, registration }`.
    - `form` and `registration` are only included when the visitor is invited or an organizer.
    - `handle` comes from `verifiedHandleFor`.
  - `registerHandler(ctx)` with input `{ answers: record }`:
    - not invited: `forbidden("You're not on the invite list.")`;
    - no active form: `notFound("Registration isn't open.")`;
    - gate closed: `forbidden("Registration closed.")`;
    - validation errors: `badRequest("Check the highlighted fields.", { errors })`;
    - success returns the `{ registration }`.
  - `declineHandler(ctx)` uses the same invite and active-form checks but no gate check, because declines always stay open (matches today).
- Admin handlers (`routes/admin.ts`). Each takes `ctx` with already-validated `ctx.input`:
  - `invitesList`, `invitesAdd {kind, entries}`, `invitesRemove {id}`
  - `formsList`, `formsGet {id}`, `formsSave {id|null, definition, revision|null}`, `formsActivate {id}`
  - `registrationsList`, returning `{ form, registrations, counts }` for the active form
  - `registrationsEdit {did, answers}`
  - `registrationsExport`, returning `pluginResponse({ headers: {"content-type": "text/csv; charset=utf-8", "content-disposition": 'attachment; filename="registrations.csv"'}, body: csv })`
  - `importData` (Task 11)
- `src/index.ts`:
  - `gatheringPlugin(options = {})` returns `PluginDescriptor` with `id: "gathering"`, `entrypoint: "@work-right/emdash-plugin-gathering"`, `capabilities: ["network:request"]`, `allowedHosts: ["public.api.bsky.app"]` and `storage: STORAGE`.
  - The default export `createPlugin()` returns `definePlugin({ ...same, routes })`.
  - Visitor routes are `me`, `register` and `decline`, each with `permission: "content:read"`; `register`/`decline` use `methods: ["POST"]`.
  - Admin routes are `invites/list|add|remove`, `forms/list|get|save|activate`, `registrations/list|edit|export` and `import`, with zod `input` schemas.

Tests:
- `me` signed out gives 401;
- `me` for a non-invited visitor gives `tier: "public"` with no form;
- the invited path returns the active form;
- `register`:
  - happy path;
  - not invited gives 403;
  - deadline passed gives 403;
  - deadline passed with a late pass succeeds;
  - validation errors give 400 with `details.errors`;
- `decline` after the deadline succeeds;
- admin: add then list invites, save then activate a form, export CSV headers and body;
- `index.ts` smoke test: `createPlugin()` has every route key and visitor routes carry `permission: "content:read"`.

TDD, then commit `feat: visitor and organizer routes wired into definePlugin`.

### Task 11: buildtreat import

**Files:** Create `src/import.ts`. Test `tests/import.test.ts`.

**Interfaces:**
- `importBuildtreat(ctx, input: BuildtreatExport, now): Promise<{ invites: number; latePasses: number; registrations: number; skipped: string[] }>`
- `BuildtreatExport = { formId: string; allowlist: {handle: string; did: string | null}[]; latePasses: {handle: string; did: string | null; granted_at: string}[]; registrations: Record<string, unknown>[] }`, which is the D1 row shapes from migrations 0002, 0006 and 0008.
- Invites become rows keyed by `inviteId("allow", handle)`, carrying the DID D1 had pinned (or null).
- Late passes are mapped the same way.
- Registrations are mapped column → answer name 1:1:
  - `name`, `email`, `phone`, `emergency_name`, `emergency_phone`, `dietary` (JSON array string → string[]), `dietary_other`, `accessibility`, `notes`, `travel_arrival`, `travel_departure`, `travel_mode`, `travel_details`, `support_need`, `support_amount`;
  - `support_contingent` 0/1 becomes `"yes"`/`"no"`;
  - `waiver_version` and `coc_version` go to `agreements.waiver` / `agreements.coc`;
  - `status` other than `confirmed`/`declined` becomes `declined` (matches chainlink #101's intent);
  - `formVersion: 1`.
- The site's seed form uses exactly these answer names. That's a site-repo concern; the README documents the mapping.
- **Insert-only**: every row (invite or registration) is written with `compareAndSet(id, null, …)`, so an existing row is kept as it is. A re-run never resets a DID pinned since the first import, and never rolls back a guest's edits. The response counts `kept` rows. (The first draft of this plan said `putMany` overwrite; that would unpin invites on a re-run.)
- Exposed as the admin route `import` with a zod input; the body is capped by EmDash's route body limit.

Tests:
- a full mapping round trip;
- an unknown status becomes declined;
- a malformed `dietary` JSON gives `[]` and is noted in `skipped`;
- a second import keeps existing rows (`kept` count), including an invite pinned and a registration edited since the first import.

TDD, then commit `feat: import buildtreat D1 export`.

### Task 12: README + verification

- [ ] The README covers:
  - install (`emdash({ plugins: [gatheringPlugin()] })`);
  - route list with permissions;
  - the identity model (Atmosphere Login, `allowedDIDs`, the did:plc caveat);
  - the form definition format with an example;
  - the import mapping;
  - attribution for the forms field model (MIT, `@emdash-cms/plugin-forms`).
- [ ] `pnpm typecheck` and `pnpm test` both pass with 0 errors.
- [ ] Integration smoke test in the scratch EmDash site (`/tmp/emdash-spike/site`):
  - `pnpm add file:~/Code/emdash-plugin-gathering`, then register the plugin;
  - dev-bypass as admin, `forms/save` + `forms/activate` + `invites/add` via curl;
  - sign in as the seeded subscriber (`/spike/login-as`, with its DID added via `invites/add`);
  - `me` returns `tier: "invited"`;
  - `register` stores a row;
  - `registrations/export` returns CSV.
  - Record the commands and outputs in the PR description.
- [ ] Commit `docs: README`, push, open the PR in `Work-Right/emdash-plugin-gathering`.

## Later plans (not this one)

- Plan 2: broadcasts (email via `ctx.email` + Bluesky DM), comail transport plugin.
- Plan 3: tier-gated sections, private photos (R2), who's coming.
- Plan 4: React admin pages, including the form builder adapted from plugin-forms.
- Plan 5: site repo, which covers the Astro theme, Svelte islands, the seed form, plugin-atproto config and the return-to middleware.
- Plan 6: cutover.

## Execution notes (2026-12-04)

Tasks 1–12 are implemented on `Work-Right/emdash-plugin-gathering` branch `feat/core`: 18 commits, 99 tests, `tsc` clean. Deviations from the plan above:

- **`validation.pattern` was removed**, along with the `safe-pattern` heuristic that briefly replaced it. Security review showed that any heuristic check for nested quantifiers can be bypassed. With the feature gone, no organizer-written regex runs on visitor input. The schema is strict, so a posted `pattern` gets a 400.
- **`registrations/export` declares `response: "raw"`.** Without it, EmDash wraps `pluginResponse()` in `{ success, data }`. The end-to-end smoke test caught this; the unit fakes couldn't.
- **`didFromUser` requires a base32 did:plc id.** The trust boundary is documented: only Admins can change a user's email.
- **The import is insert-only** (plugin commit `002ebb4`, from PR-Agent on gathering #1): existing invites and registrations are kept, so re-running it can't unpin a handle or roll back edits. Task 11 above is updated to match.
- **End-to-end smoke test** in the scratch EmDash 1.7.0 site:
  - form save and activate;
  - DID invite;
  - visitor `me` / `register` (with a 400 when the agreement is missing) / `decline` / re-register;
  - Subscriber calling an admin route gets 403;
  - anonymous call gets 401;
  - missing CSRF header gets `CSRF_REJECTED`;
  - an invalid form gets a 400 with the issues listed;
  - CSV export returns `text/csv`.
