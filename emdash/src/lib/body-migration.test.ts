import { describe, expect, it } from "vitest";
import { renderMarkdown } from "$lib/markdown/render";
import { renderBody } from "./body";
import { type Api, type BackupEntry, type EntryInfo, type FieldInfo, migrateBodies, toPortableText } from "./body-migration";

function fakeApi(fields: Record<string, FieldInfo[]>, entries: Record<string, EntryInfo[]>) {
	const calls: string[] = [];
	const api: Api = {
		fields: async (c) => fields[c].map((f) => ({ ...f })),
		entries: async (c) => entries[c],
		deleteField: async (c, s) => {
			calls.push(`delete ${c}.${s}`);
			fields[c] = fields[c].filter((f) => f.slug !== s);
		},
		createPortableTextField: async (c, s) => {
			calls.push(`create ${c}.${s}`);
			fields[c].push({ slug: s, type: "portableText" });
		},
		reorderFields: async (c, slugs) => void calls.push(`reorder ${c} ${slugs.join(",")}`),
		updateBody: async (c, id, body) => void calls.push(`update ${c}/${id} ${body.length}`),
		publish: async (c, id) => void calls.push(`publish ${c}/${id}`),
	};
	return { api, calls };
}

function memBackup(initial: BackupEntry[] | null = null) {
	let data = initial;
	return { read: async () => data, write: async (e: BackupEntry[]) => void (data = e), get: () => data };
}

const textFields = () => ({
	retreat_sections: [{ slug: "title", type: "string" }, { slug: "body", type: "text" }, { slug: "order", type: "integer" }],
	updates: [{ slug: "title", type: "string" }, { slug: "body", type: "text" }],
});

describe("migrateBodies", () => {
	it("backs up before dropping, restores field order, converts and republishes", async () => {
		const { api, calls } = fakeApi(textFields(), {
			retreat_sections: [
				{ id: "s1", status: "published", body: "## Plan\n\n- **Check-in** — 4pm" },
				{ id: "s2", status: "draft", body: "Draft only" },
				{ id: "s3", status: "published", body: "" },
			],
			updates: [],
		});
		const backup = memBackup();
		await migrateBodies(api, backup, () => {});
		expect(backup.get()?.map((e) => e.id)).toEqual(["s1", "s2"]);
		expect(calls).toEqual([
			"delete retreat_sections.body",
			"create retreat_sections.body",
			"reorder retreat_sections title,body,order",
			"delete updates.body",
			"create updates.body",
			"reorder updates title,body",
			"update retreat_sections/s1 2",
			"publish retreat_sections/s1",
			"update retreat_sections/s2 1",
		]);
	});

	it("refuses entries with unpublished changes before touching the schema", async () => {
		const { api, calls } = fakeApi(textFields(), {
			retreat_sections: [{ id: "s1", status: "published", draftRevisionId: "r2", body: "x" }],
			updates: [],
		});
		await expect(migrateBodies(api, memBackup(), () => {})).rejects.toThrow(/unpublished changes \(s1\)/);
		expect(calls).toEqual([]);
	});

	it("resumes from the backup after an interrupted run", async () => {
		const fields = textFields();
		fields.retreat_sections = fields.retreat_sections.filter((f) => f.slug !== "body");
		fields.updates = [{ slug: "title", type: "string" }, { slug: "body", type: "portableText" }];
		const { api, calls } = fakeApi(fields, { retreat_sections: [], updates: [] });
		await migrateBodies(api, memBackup([{ collection: "retreat_sections", id: "s1", status: "published", markdown: "Hi" }]), () => {});
		expect(calls).toEqual([
			"create retreat_sections.body",
			"reorder retreat_sections title,body,order",
			"update retreat_sections/s1 1",
			"publish retreat_sections/s1",
		]);
	});
});

describe("migrateBodies re-run", () => {
	it("never overwrites a body that is already rich text", async () => {
		const fields = {
			retreat_sections: [{ slug: "title", type: "string" }, { slug: "body", type: "portableText" }],
			updates: [{ slug: "title", type: "string" }, { slug: "body", type: "portableText" }],
		};
		const edited = [{ _type: "block", _key: "k", style: "normal", markDefs: [], children: [] }];
		const { api, calls } = fakeApi(fields, {
			retreat_sections: [
				{ id: "s1", status: "published", body: edited },
				{ id: "s2", status: "published", body: null },
			],
			updates: [],
		});
		const backup = memBackup([
			{ collection: "retreat_sections", id: "s1", status: "published", markdown: "Old" },
			{ collection: "retreat_sections", id: "s2", status: "published", markdown: "Old" },
		]);
		await migrateBodies(api, backup, () => {});
		expect(calls).toEqual(["update retreat_sections/s2 1", "publish retreat_sections/s2"]);
	});
});

describe("migrateBodies progress", () => {
	it("marks converted entries done, so a re-run leaves even a cleared body alone", async () => {
		const fields = () => ({
			retreat_sections: [{ slug: "title", type: "string" }, { slug: "body", type: "portableText" }],
			updates: [{ slug: "title", type: "string" }, { slug: "body", type: "portableText" }],
		});
		const backup = memBackup([{ collection: "retreat_sections", id: "s1", status: "published", markdown: "Old" }]);
		await migrateBodies(fakeApi(fields(), { retreat_sections: [{ id: "s1", status: "published", body: null }], updates: [] }).api, backup, () => {});
		expect(backup.get()?.[0].done).toBe(true);
		const rerun = fakeApi(fields(), { retreat_sections: [{ id: "s1", status: "published", body: null }], updates: [] });
		await migrateBodies(rerun.api, backup, () => {});
		expect(rerun.calls).toEqual([]);
	});
});

describe("migrateBodies publish failure", () => {
	it("a re-run publishes an entry whose body was written but whose publish failed", async () => {
		const fields = () => ({
			retreat_sections: [{ slug: "title", type: "string" }, { slug: "body", type: "portableText" }],
			updates: [{ slug: "title", type: "string" }, { slug: "body", type: "portableText" }],
		});
		const backup = memBackup([{ collection: "retreat_sections", id: "s1", status: "published", markdown: "Old" }]);
		const first = fakeApi(fields(), { retreat_sections: [{ id: "s1", status: "published", body: null }], updates: [] });
		first.api.publish = () => Promise.reject(new Error("network"));
		await expect(migrateBodies(first.api, backup, () => {})).rejects.toThrow("network");
		expect(backup.get()?.[0]).toMatchObject({ converted: true });
		expect(backup.get()?.[0].done).toBeUndefined();
		const blocks = [{ _type: "block", _key: "k", style: "normal", markDefs: [], children: [] }];
		const rerun = fakeApi(fields(), { retreat_sections: [{ id: "s1", status: "draft", body: blocks }], updates: [] });
		await migrateBodies(rerun.api, backup, () => {});
		expect(rerun.calls).toEqual(["publish retreat_sections/s1"]);
		expect(backup.get()?.[0].done).toBe(true);
	});
});

describe("toPortableText", () => {
	it("turns a builders fence into a Builders block", () => {
		const blocks = toPortableText("Hi\n\n```builders\n@alice.example — Bio\n```\n\n```js\nx\n```");
		expect(blocks.map((b) => b._type)).toEqual(["block", "builders", "code"]);
		expect(blocks[1]).toMatchObject({ people: "@alice.example — Bio" });
	});

	it("converted bodies render as the markdown did", () => {
		const md = [
			"## Getting there",
			"",
			"Fly into the nearest airport. We'll **pick you up** — see [the guide](https://example.com/guide).",
			"",
			"- **Arrive** — Thursday afternoon",
			"- **Leave** — Sunday morning",
			"",
			"1. Pack layers",
			"2. Bring a laptop",
		].join("\n");
		const norm = (h: string) => h.replace(/\s+/g, " ").trim();
		expect(norm(renderBody(toPortableText(md)))).toBe(norm(renderMarkdown(md)));
	});
});
