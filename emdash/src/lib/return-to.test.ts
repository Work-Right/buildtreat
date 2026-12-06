import { describe, expect, it } from "vitest";

import { safeReturnTo } from "./return-to";

const ORIGIN = "https://site.test";

describe("safeReturnTo", () => {
	it("accepts same-origin paths with query and hash", () => {
		expect(safeReturnTo("/register?x=1#form", ORIGIN)).toBe("/register?x=1#form");
		expect(safeReturnTo("%2Fupdates%2Fabc", ORIGIN)).toBe("/updates/abc");
	});
	it("rejects anything that could leave the site or reach the admin", () => {
		for (const bad of [
			"https://evil.test/",
			"//evil.test",
			"/\\evil.test",
			"%2F%2Fevil.test",
			"javascript:alert(1)",
			"relative/path",
			"",
			"%E0%A4%A",
			"/_emdash/admin",
			"/_emdash/api/auth/atproto/login",
		]) {
			expect(safeReturnTo(bad, ORIGIN), bad).toBeNull();
		}
	});
});
