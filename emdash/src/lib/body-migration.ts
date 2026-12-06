/**
 * One-time move of `retreat_sections` and `updates` bodies from markdown
 * (`text`) to rich text (`portableText`), through EmDash's admin API.
 *
 * EmDash won't change a field's type when its column type changes (TEXT →
 * JSON), so the field is dropped and re-created, which drops the stored
 * bodies with it. Hence the order:
 *   1. read every entry's markdown body into a backup file (or reuse the
 *      backup from an earlier, interrupted run);
 *   2. drop `body`, re-create it as `portableText`, restore the field order;
 *   3. write each body back as Portable Text (`markdownToPortableText`) and
 *      republish the entries that were published.
 * Every step is safe to re-run: each converted entry is marked done in the
 * backup, and a body that is already rich text is never overwritten from it.
 * Between steps 2 and 3 (seconds, for a handful of entries) the live pages
 * show those sections and updates without a body. Entries with an unpublished draft are refused
 * up front: their draft revision would keep a markdown string the rich-text
 * editor can't open. Publish or discard those drafts first.
 *
 * Run with `emdash/scripts/body-to-portable-text.ts`.
 */
import { markdownToPortableText, type PortableTextBlock } from "emdash/client";

export const COLLECTIONS = ["retreat_sections", "updates"] as const;
export const BODY = "body";

export interface FieldInfo {
	slug: string;
	type: string;
}

export interface EntryInfo {
	id: string;
	status: string;
	/** Set when the entry has saved, unpublished changes. */
	draftRevisionId?: string | null;
	body: unknown;
}

export interface BackupEntry {
	collection: string;
	id: string;
	status: string;
	markdown: string;
	/** Set once the body was written back as Portable Text. */
	converted?: boolean;
	/** Set once written back and (if it was live) republished; a re-run skips it. */
	done?: boolean;
}

export interface Api {
	fields(collection: string): Promise<FieldInfo[]>;
	entries(collection: string): Promise<EntryInfo[]>;
	deleteField(collection: string, slug: string): Promise<void>;
	createPortableTextField(collection: string, slug: string, label: string): Promise<void>;
	reorderFields(collection: string, slugs: string[]): Promise<void>;
	updateBody(collection: string, id: string, body: PortableTextBlock[]): Promise<void>;
	publish(collection: string, id: string): Promise<void>;
}

export interface BackupStore {
	read(): Promise<BackupEntry[] | null>;
	write(entries: BackupEntry[]): Promise<void>;
}

/** The markdown bodies to carry over. Throws on entries a migration would damage. */
export function collectBackup(collection: string, entries: EntryInfo[]): BackupEntry[] {
	const drafts = entries.filter((e) => e.draftRevisionId);
	if (drafts.length) {
		throw new Error(
			`${collection}: ${drafts.length} entr${drafts.length === 1 ? "y has" : "ies have"} unpublished changes (${drafts
				.map((e) => e.id)
				.join(", ")}). Publish or discard them first.`,
		);
	}
	return entries
		.filter((e) => typeof e.body === "string" && e.body.trim())
		.map((e) => ({ collection, id: e.id, status: e.status, markdown: e.body as string }));
}

/**
 * Rich text for a markdown body. A ```builders fence becomes a Builders block,
 * so it opens in the editor as the block rather than as code.
 */
export const toPortableText = (markdown: string): PortableTextBlock[] =>
	markdownToPortableText(markdown).map((b) =>
		b._type === "code" && b.language === "builders" && typeof b.code === "string"
			? { _type: "builders", _key: b._key, people: b.code }
			: b,
	);

export interface MigrationLog {
	(line: string): void;
}

/**
 * The field order to restore: the order before the run, or, when an earlier
 * run already dropped `body`, the seed's place for it (right after `title`).
 */
export function fieldOrder(slugs: string[]): string[] {
	if (slugs.includes(BODY)) return slugs;
	const at = slugs.indexOf("title") + 1;
	return [...slugs.slice(0, at), BODY, ...slugs.slice(at)];
}

export async function migrateBodies(api: Api, backup: BackupStore, log: MigrationLog = console.log): Promise<void> {
	const fieldsBefore = new Map<string, FieldInfo[]>();
	for (const c of COLLECTIONS) fieldsBefore.set(c, await api.fields(c));
	const pending = COLLECTIONS.filter((c) => fieldsBefore.get(c)!.find((f) => f.slug === BODY)?.type !== "portableText");

	// 1. Backup: reuse an earlier run's (the fields may already be gone), else read now.
	let saved = await backup.read();
	if (saved) log(`Using the existing backup (${saved.length} bodies).`);
	else {
		saved = [];
		for (const c of pending) saved.push(...collectBackup(c, await api.entries(c)));
		await backup.write(saved);
		log(`Backed up ${saved.length} markdown bodies.`);
	}

	// 2. Schema: drop and re-create `body` where it isn't rich text yet.
	for (const c of pending) {
		const fields = fieldsBefore.get(c)!;
		const hadBody = fields.some((f) => f.slug === BODY);
		if (hadBody) {
			await api.deleteField(c, BODY);
			log(`${c}: dropped the markdown body field.`);
		}
		await api.createPortableTextField(c, BODY, "Body");
		await api.reorderFields(c, fieldOrder(fields.map((f) => f.slug)));
		log(`${c}: body is rich text.`);
	}

	// 3. Content: each backed-up body as Portable Text, republished if it was
	// live. An entry whose body is already rich text was done by an earlier run
	// (and may have been edited since), so it's left alone.
	const current = new Map<string, unknown>();
	for (const c of new Set(saved.map((e) => e.collection))) {
		for (const e of await api.entries(c)) current.set(`${c}/${e.id}`, e.body);
	}
	for (const e of saved) {
		const key = `${e.collection}/${e.id}`;
		if (e.done) {
			log(`${key}: already converted, left as is.`);
			continue;
		}
		if (!e.converted) {
			// Rich text this run didn't write: someone has edited it since. Leave it
			// (and its publish state) alone.
			if (Array.isArray(current.get(key))) {
				e.done = true;
				await backup.write(saved);
				log(`${key}: already rich text, left as is.`);
				continue;
			}
			await api.updateBody(e.collection, e.id, toPortableText(e.markdown));
			e.converted = true;
			await backup.write(saved);
		}
		// A failed publish leaves `done` unset, so a re-run publishes it.
		if (e.status === "published") await api.publish(e.collection, e.id);
		e.done = true;
		await backup.write(saved);
		log(`${key}: converted${e.status === "published" ? " and republished" : ""}.`);
	}
	log("Done.");
}
