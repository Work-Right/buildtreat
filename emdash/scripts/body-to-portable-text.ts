/**
 * Move the site's section and update bodies from markdown to rich text
 * (see `src/lib/body-migration.ts` for the steps and why they're safe).
 *
 *   node emdash/scripts/body-to-portable-text.ts \
 *     --site https://buildersretre.at --token-file <file> --backup /tmp/bodies-backup.json
 *
 * The token is an EmDash API token with `schema:manage` and content rights
 * (an Admin's). It is read from a file so it never reaches the shell history.
 * The backup holds public page content only; keep it until the site looks
 * right, since the old bodies are gone from the live entries once the field
 * is dropped.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";

import { type Api, type BackupEntry, type EntryInfo, type FieldInfo, migrateBodies } from "../src/lib/body-migration.ts";

const { values } = parseArgs({
	options: { site: { type: "string" }, "token-file": { type: "string" }, backup: { type: "string" } },
});
if (!values.site || !values["token-file"] || !values.backup) {
	console.error("usage: --site <origin> --token-file <file> --backup <file>");
	process.exit(2);
}
const site = new URL(values.site).origin;
const token = readFileSync(values["token-file"], "utf8").trim();
const backupPath = values.backup;

async function call(path: string, init: { method?: string; body?: unknown } = {}): Promise<unknown> {
	const res = await fetch(new URL(path, site), {
		method: init.method ?? "GET",
		headers: { authorization: `Bearer ${token}`, "x-emdash-request": "1", "content-type": "application/json" },
		...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
	});
	const text = await res.text();
	if (!res.ok) throw new Error(`${init.method ?? "GET"} ${path} → ${res.status}: ${text.slice(0, 300)}`);
	return text ? JSON.parse(text) : null;
}

const data = (v: unknown) => ((v as { data?: unknown })?.data ?? v) as Record<string, unknown>;
const path = (c: string, rest = "") => `/_emdash/api/schema/collections/${encodeURIComponent(c)}/fields${rest}`;

const api: Api = {
	async fields(c) {
		const d = data(await call(path(c)));
		const list = (Array.isArray(d) ? d : (d.fields ?? d.items ?? [])) as FieldInfo[];
		return list.map((f) => ({ slug: f.slug, type: f.type }));
	},
	async entries(c) {
		const out: EntryInfo[] = [];
		let cursor: string | undefined;
		do {
			const q = new URLSearchParams({ limit: "100", ...(cursor ? { cursor } : {}) });
			const d = data(await call(`/_emdash/api/content/${encodeURIComponent(c)}?${q}`)) as {
				items?: Array<{ id: string; status: string; draftRevisionId?: string | null; data?: { body?: unknown } }>;
				nextCursor?: string | null;
			};
			for (const it of d.items ?? []) out.push({ id: it.id, status: it.status, draftRevisionId: it.draftRevisionId, body: it.data?.body });
			cursor = d.nextCursor ?? undefined;
		} while (cursor);
		return out;
	},
	deleteField: async (c, slug) => void (await call(path(c, `/${encodeURIComponent(slug)}`), { method: "DELETE" })),
	createPortableTextField: async (c, slug, label) =>
		void (await call(path(c), { method: "POST", body: { slug, label, type: "portableText", validation: null } })),
	reorderFields: async (c, fieldSlugs) => void (await call(path(c, "/reorder"), { method: "POST", body: { fieldSlugs } })),
	updateBody: async (c, id, body) =>
		void (await call(`/_emdash/api/content/${encodeURIComponent(c)}/${encodeURIComponent(id)}`, { method: "PUT", body: { data: { body } } })),
	publish: async (c, id) =>
		void (await call(`/_emdash/api/content/${encodeURIComponent(c)}/${encodeURIComponent(id)}/publish`, { method: "POST", body: {} })),
};

await migrateBodies(api, {
	read: async () => (existsSync(backupPath) ? (JSON.parse(readFileSync(backupPath, "utf8")) as BackupEntry[]) : null),
	write: async (entries) => writeFileSync(backupPath, JSON.stringify(entries, null, 2), { mode: 0o600 }),
});
