import { describe, expect, it } from "vitest";

import {
	RETURN_TO_COOKIE,
	afterCallback,
	afterLogin,
	isCallback,
	isLogin,
	readCookie,
	safeReturnTo,
} from "./return-to";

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

describe("route matching", () => {
	it("matches the Atmosphere Login routes exactly", () => {
		expect(isLogin("POST", "/_emdash/api/auth/atproto/login")).toBe(true);
		expect(isLogin("GET", "/_emdash/api/auth/atproto/login")).toBe(false);
		expect(isCallback("GET", "/_emdash/api/auth/atproto/callback")).toBe(true);
		expect(isCallback("GET", "/_emdash/api/auth/atproto/callback/x")).toBe(false);
	});
});

describe("readCookie", () => {
	it("reads one cookie from a Cookie header", () => {
		expect(readCookie(`a=1; ${RETURN_TO_COOKIE}=%2Fregister; b=2`, RETURN_TO_COOKIE)).toBe("%2Fregister");
		expect(readCookie("a=1", RETURN_TO_COOKIE)).toBeNull();
		expect(readCookie(null, RETURN_TO_COOKIE)).toBeNull();
	});
});

describe("afterLogin", () => {
	const ok = () => new Response(JSON.stringify({ success: true, data: { url: "https://pds.test/authorize" } }), { status: 200 });

	it("stores a safe returnTo in an HttpOnly cookie on a successful login", () => {
		const res = afterLogin(ok(), "/register", ORIGIN, true);
		const cookie = res.headers.get("set-cookie") ?? "";
		expect(cookie).toContain(`${RETURN_TO_COOKIE}=%2Fregister`);
		expect(cookie).toContain("HttpOnly");
		expect(cookie).toContain("SameSite=Lax");
		expect(cookie).toContain("Secure");
		expect(cookie).toContain("Max-Age=600");
	});
	it("omits Secure on plain-http dev", () => {
		expect(afterLogin(ok(), "/register", ORIGIN, false).headers.get("set-cookie")).not.toContain("Secure");
	});
	it("sets nothing for an unsafe path, a missing one, or a failed login", () => {
		expect(afterLogin(ok(), "//evil.test", ORIGIN, true).headers.get("set-cookie")).toBeNull();
		expect(afterLogin(ok(), null, ORIGIN, true).headers.get("set-cookie")).toBeNull();
		const failed = new Response("{}", { status: 400 });
		expect(afterLogin(failed, "/register", ORIGIN, true).headers.get("set-cookie")).toBeNull();
	});
});

describe("afterCallback", () => {
	const toAdmin = () =>
		new Response(null, { status: 302, headers: [["location", "/_emdash/admin"], ["set-cookie", "session=abc; Path=/"]] });

	it("sends a successful sign-in back to the saved page and clears the cookie", () => {
		const res = afterCallback(toAdmin(), "%2Fregister", ORIGIN, true);
		expect(res.status).toBe(302);
		expect(res.headers.get("location")).toBe("/register");
		const cookies = res.headers.getSetCookie();
		expect(cookies).toContain("session=abc; Path=/");
		expect(cookies.some((c) => c.startsWith(`${RETURN_TO_COOKIE}=;`) && c.includes("Max-Age=0"))).toBe(true);
	});
	it("leaves the admin redirect alone without a cookie", () => {
		const res = afterCallback(toAdmin(), null, ORIGIN, true);
		expect(res.headers.get("location")).toBe("/_emdash/admin");
		expect(res.headers.getSetCookie()).toEqual(["session=abc; Path=/"]);
	});
	it("never follows an unsafe cookie, but still clears it", () => {
		const res = afterCallback(toAdmin(), "%2F%2Fevil.test", ORIGIN, true);
		expect(res.headers.get("location")).toBe("/_emdash/admin");
		expect(res.headers.getSetCookie().some((c) => c.startsWith(`${RETURN_TO_COOKIE}=;`))).toBe(true);
	});
	it("doesn't touch error redirects (to the admin login), only clears the cookie", () => {
		const err = new Response(null, {
			status: 302,
			headers: { location: "/_emdash/admin/login?error=not_allowed" },
		});
		const res = afterCallback(err, "%2Fregister", ORIGIN, true);
		expect(res.headers.get("location")).toBe("/_emdash/admin/login?error=not_allowed");
		expect(res.headers.getSetCookie().some((c) => c.startsWith(`${RETURN_TO_COOKIE}=;`))).toBe(true);
	});
});
