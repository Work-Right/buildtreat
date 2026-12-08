import { describe, expect, it } from "vitest";
import { type D1Like, writerResolver } from "./writers";

function fakeDb(rows: Record<string, unknown>) {
	const seen: Array<{ sql: string; values: unknown[] }> = [];
	const db: D1Like = {
		prepare: (sql) => ({
			bind: (...values) => ({
				first: async <T>() => {
					seen.push({ sql, values });
					const did = rows[String(values[0])];
					return (did === undefined ? null : { did }) as T | null;
				},
			}),
		}),
	};
	return { db, seen };
}

describe("writerResolver", () => {
	it("joins the entry's system author_id to Atmosphere Login's DID, with a bound parameter", async () => {
		const { db, seen } = fakeDb({ e1: "did:plc:vptcmdzosgrnra7rwslui7yh" });
		expect(await writerResolver(db, "updates")("e1")).toBe("did:plc:vptcmdzosgrnra7rwslui7yh");
		expect(seen[0].sql).toContain('FROM "ec_updates" AS c');
		expect(seen[0].sql).toContain("o.user_id = c.author_id AND o.provider = 'atproto'");
		expect(seen[0].sql).toContain("WHERE c.id = ?");
		expect(seen[0].values).toEqual(["e1"]);
	});

	it("never interpolates a collection that isn't a plain slug", async () => {
		const { db, seen } = fakeDb({ e1: "did:plc:vptcmdzosgrnra7rwslui7yh" });
		expect(await writerResolver(db, 'updates"; DROP TABLE users; --')("e1")).toBeNull();
		expect(seen).toEqual([]);
	});

	it("credits nobody without a row, a DID-shaped value, or a database", async () => {
		const { db } = fakeDb({ bad: "not-a-did" });
		expect(await writerResolver(db, "updates")("missing")).toBeNull();
		expect(await writerResolver(db, "updates")("bad")).toBeNull();
		expect(await writerResolver(undefined, "updates")("e1")).toBeNull();
	});
});
