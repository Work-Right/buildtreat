import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

/** JSONC → JSON: drop whole-line and trailing `//` comments (no URLs in these files). */
const read = (name: string) =>
	JSON.parse(
		readFileSync(fileURLToPath(new URL(`../../${name}`, import.meta.url)), "utf8")
			.split("\n")
			.map((line) => line.replace(/(^|\s)\/\/.*$/, ""))
			.join("\n"),
	) as {
		name: string;
		workers_dev?: boolean;
		d1_databases: Array<{ binding: string; database_id?: string; remote?: boolean }>;
		kv_namespaces: Array<{ binding: string; id: string }>;
		r2_buckets: Array<{ binding: string; bucket_name: string; remote?: boolean }>;
	};

describe("wrangler.cutover.jsonc", () => {
	const main = read("wrangler.jsonc");
	const cutover = read("wrangler.cutover.jsonc");

	it("points at the same worker and resources as wrangler.jsonc", () => {
		expect(cutover.name).toBe(main.name);
		const ids = (c: typeof main) => ({
			d1: c.d1_databases.map((d) => [d.binding, d.database_id]),
			kv: c.kv_namespaces.map((k) => [k.binding, k.id]),
			r2: c.r2_buckets.map((r) => [r.binding, r.bucket_name]),
		});
		expect(ids(cutover)).toEqual(ids(main));
	});

	it("binds the database and buckets remotely, and stays off workers.dev", () => {
		expect(cutover.d1_databases.every((d) => d.remote === true && d.database_id)).toBe(true);
		expect(cutover.r2_buckets.every((r) => r.remote === true)).toBe(true);
		expect(cutover.workers_dev).toBe(false);
		expect(main.workers_dev).toBe(false);
	});
});
