import { describe, expect, it } from "vitest";
import { blockForSetup, isAtmospherePath, isAtmosphereRequest } from "./setup-guard";

const CALLBACK = "/_emdash/api/auth/atproto/callback";

describe("blockForSetup", () => {
	it("refuses Atmosphere sign-in before setup when contributors are admitted", async () => {
		for (const path of [CALLBACK, "/_emdash/api/auth/atproto/login", "/_emdash/api/setup/atproto-admin"]) {
			expect(await blockForSetup({ path, contributorSignin: true, readSetupComplete: async () => null })).toBe(true);
		}
	});

	it("allows it once setup is complete", async () => {
		expect(await blockForSetup({ path: CALLBACK, contributorSignin: true, readSetupComplete: async () => true })).toBe(false);
		expect(await blockForSetup({ path: CALLBACK, contributorSignin: true, readSetupComplete: async () => "true" })).toBe(false);
	});

	it("fails closed when setup state can't be read", async () => {
		expect(await blockForSetup({ path: CALLBACK, contributorSignin: true, readSetupComplete: () => Promise.reject(new Error("db")) })).toBe(true);
	});

	it("leaves organizer-only builds and other routes alone", async () => {
		const never = () => Promise.reject(new Error("not called"));
		expect(await blockForSetup({ path: CALLBACK, contributorSignin: false, readSetupComplete: never })).toBe(false);
		expect(await blockForSetup({ path: "/", contributorSignin: true, readSetupComplete: never })).toBe(false);
	});

	it("covers everything under the atproto auth prefix and the setup route", () => {
		expect(isAtmospherePath(`${CALLBACK}/`)).toBe(true);
		expect(isAtmospherePath("/_emdash/api/auth/atproto/some-future-route")).toBe(true);
		expect(isAtmospherePath("/_EMDASH/api/auth/atproto/callback")).toBe(true);
		expect(isAtmospherePath("/_emdash/api/setup/atproto-admin")).toBe(true);
		expect(isAtmospherePath("/_emdash/api/auth/atprotox")).toBe(false);
		expect(isAtmospherePath("/_emdash/api/auth/passkey/options")).toBe(false);
		expect(isAtmospherePath("/.well-known/atproto-client-metadata.json")).toBe(false);
	});

	it("isn't fooled by encoding, repeated slashes or dot segments", () => {
		for (const path of [
			"/_emdash/api/auth/atproto%2Fcallback",
			"/_emdash/api/auth/%61tproto/callback",
			"//_emdash//api/auth/atproto/callback",
			"/_emdash/api/auth/x/../atproto/callback",
			"/_emdash/./api/setup/atproto-admin",
			"/_emdash/api/auth/atproto/callback%",
			"/_emdash/api/auth/%2525",
		]) {
			expect(isAtmospherePath(path), path).toBe(true);
		}
		expect(isAtmospherePath("/updates/hello%20world")).toBe(false);
	});

	it("trusts the route Astro matched", () => {
		expect(isAtmosphereRequest({ path: "/anything", routePattern: "/_emdash/api/auth/atproto/callback" })).toBe(true);
		expect(isAtmosphereRequest({ path: "/", routePattern: "/" })).toBe(false);
	});
});
