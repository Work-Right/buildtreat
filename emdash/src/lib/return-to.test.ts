import { describe, expect, it } from "vitest";

import { safeReturnTo } from "./return-to";

const ORIGIN = "https://site.test";

describe("safeReturnTo", () => {
	it("accepts same-origin paths with query and hash", () => {
		expect(safeReturnTo("/register?x=1#form", ORIGIN)).toBe("/register?x=1#form");
		expect(safeReturnTo("%2Fupdates%2Fabc", ORIGIN)).toBe("/updates/abc");
	});
	it("is idempotent, so the callback's second check keeps percent-escapes intact", () => {
		for (const path of ["/updates/abc?q=50%25", "/a%2Fb", "/register?x=1#form", "%2Fupdates%2Fabc"]) {
			const once = safeReturnTo(path, ORIGIN);
			expect(once, path).not.toBeNull();
			expect(safeReturnTo(once!, ORIGIN), path).toBe(once);
		}
		expect(safeReturnTo("/updates/abc?q=50%25", ORIGIN)).toBe("/updates/abc?q=50%25");
		expect(safeReturnTo("/%2F%2Fevil.test", ORIGIN)).toBeNull();
		expect(safeReturnTo("/%5F%65mdash/admin", ORIGIN)).toBeNull();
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
			"/.//evil.test",
			"/..//evil.test",
			"/a/..//evil.test",
			"/%2E//evil.test",
		]) {
			expect(safeReturnTo(bad, ORIGIN), bad).toBeNull();
		}
	});
});
