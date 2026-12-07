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
	it("reads the atproto DID Atmosphere Login recorded for the user, with a bound parameter", async () => {
		const { db, seen } = fakeDb({ u1: "did:plc:vptcmdzosgrnra7rwslui7yh" });
		expect(await writerResolver(db)("u1")).toBe("did:plc:vptcmdzosgrnra7rwslui7yh");
		expect(seen[0].sql).toContain("provider = 'atproto'");
		expect(seen[0].sql).toContain("user_id = ?");
		expect(seen[0].values).toEqual(["u1"]);
	});

	it("credits nobody without a row, a DID-shaped value, or a database", async () => {
		const { db } = fakeDb({ bad: "not-a-did" });
		expect(await writerResolver(db)("missing")).toBeNull();
		expect(await writerResolver(db)("bad")).toBeNull();
		expect(await writerResolver(undefined)("u1")).toBeNull();
	});
});
