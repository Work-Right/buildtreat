import { describe, expect, it } from "vitest";

import { callGathering, failureStatus, guestCaller, type RunWithRuntime } from "./plugin";

const DID = "did:plc:ewvi7nxzyoun6zhxrhs64oiz";

function recorder(result: unknown) {
	const calls: Array<{ pluginId: string; method: string; path: string; url: string; body: string; caller: unknown }> = [];
	const run: RunWithRuntime = async (fn) =>
		fn({
			handlePluginApiRoute: async (pluginId, method, path, request, caller) => {
				calls.push({ pluginId, method, path, url: request.url, body: await request.text(), caller });
				return result;
			},
		});
	return { run, calls };
}

describe("callGathering", () => {
	it("calls the plugin in-process with the guest's DID as the caller id", async () => {
		const { run, calls } = recorder({ success: true, data: { tier: "invited" } });
		const res = await callGathering({ guest: { did: DID }, method: "GET", path: "/me", origin: "https://site.test" }, run);
		expect(res).toEqual({ success: true, data: { tier: "invited" } });
		expect(calls[0]).toMatchObject({
			pluginId: "gathering",
			method: "GET",
			path: "/me",
			url: "https://site.test/_emdash/api/plugins/gathering/me",
			body: "",
			caller: { id: DID, role: 10 },
		});
	});
	it("sends a JSON body on POST and no caller for anonymous calls", async () => {
		const { run, calls } = recorder({ success: true, data: [] });
		await callGathering({ guest: null, method: "POST", path: "register", body: { answers: { name: "A" } }, origin: "https://site.test" }, run);
		expect(calls[0]!.caller).toBeNull();
		expect(JSON.parse(calls[0]!.body)).toEqual({ answers: { name: "A" } });
	});
});

describe("callGathering query", () => {
	it("puts GET input in the query string, keeping the route path clean", async () => {
		const { run, calls } = recorder({ success: true, data: null });
		await callGathering({ guest: null, method: "GET", path: "photos/file", query: { id: "a b&c" }, origin: "https://site.test" }, run);
		expect(calls[0]!.path).toBe("/photos/file");
		expect(new URL(calls[0]!.url).searchParams.get("id")).toBe("a b&c");
		expect(new URL(calls[0]!.url).pathname).toBe("/_emdash/api/plugins/gathering/photos/file");
	});
});

describe("guestCaller", () => {
	it("is Subscriber-level and carries nothing but the DID", () => {
		expect(guestCaller({ did: DID })).toEqual({ id: DID, email: "", name: null, role: 10, createdAt: new Date(0) });
	});
});

describe("failureStatus", () => {
	it("uses the plugin's status, else maps error codes", () => {
		expect(failureStatus({ status: 409 })).toBe(409);
		expect(failureStatus({ error: { code: "FORBIDDEN" } })).toBe(403);
		expect(failureStatus({ error: { code: "BAD_REQUEST" } })).toBe(400);
		expect(failureStatus({})).toBe(500);
	});
});
