import { describe, expect, it } from "vitest";

import { PHOTO_CACHE_CONTROL, PHOTO_ID_RE, photoResponse } from "./photo-proxy";

const raw = (status: number, headers: Array<[string, string]>, body: unknown) => ({
	success: true as const,
	data: { __emdashPluginResponse: true, status, headers, body },
});
const bytes = new Uint8Array([0xff, 0xd8, 0xff, 0xd9]);

describe("photoResponse", () => {
	it("serves the bytes with the plugin's image type and a private cache header", async () => {
		const res = photoResponse(raw(200, [["content-type", "image/jpeg"], ["cache-control", "public, max-age=99"]], { kind: "bytes", value: bytes }));
		expect(res.status).toBe(200);
		expect(res.headers.get("content-type")).toBe("image/jpeg");
		expect(res.headers.get("cache-control")).toBe(PHOTO_CACHE_CONTROL);
		expect(res.headers.get("x-content-type-options")).toBe("nosniff");
		expect(new Uint8Array(await res.arrayBuffer())).toEqual(bytes);
	});

	it("is a 404 for a photo the plugin won't show, and for denied or unauthenticated calls", () => {
		expect(photoResponse(raw(404, [["content-type", "text/plain"]], { kind: "text", value: "Not found" })).status).toBe(404);
		expect(photoResponse({ success: false, status: 403, error: { code: "FORBIDDEN" } }).status).toBe(404);
		expect(photoResponse({ success: false, status: 401 }).status).toBe(404);
		expect(photoResponse(raw(403, [["content-type", "text/plain"]], { kind: "text", value: "no" })).status).toBe(404);
	});

	it("refuses non-image types and odd results rather than serving them", () => {
		expect(photoResponse(raw(200, [["content-type", "text/html"]], { kind: "bytes", value: bytes })).status).toBe(502);
		expect(photoResponse(raw(200, [], { kind: "bytes", value: bytes })).status).toBe(502);
		expect(photoResponse(raw(200, [["content-type", "image/png"]], { kind: "text", value: "x" })).status).toBe(502);
		expect(photoResponse({ success: true, data: { not: "raw" } }).status).toBe(502);
		expect(photoResponse({ success: false, error: { code: "INTERNAL_ERROR" } }).status).toBe(502);
	});

	it("passes a storage outage through without caching it", () => {
		const res = photoResponse(raw(503, [["content-type", "text/plain"]], { kind: "text", value: "Photo storage isn't set up yet." }));
		expect(res.status).toBe(503);
		expect(res.headers.get("cache-control")).toBe("no-store");
	});
});

describe("PHOTO_ID_RE", () => {
	it("accepts only the plugin's lowercase UUIDs", () => {
		expect(PHOTO_ID_RE.test("0b5f3c1e-2d4a-4b8c-9e7f-1a2b3c4d5e6f")).toBe(true);
		expect(PHOTO_ID_RE.test("0B5F3C1E-2D4A-4B8C-9E7F-1A2B3C4D5E6F")).toBe(false);
		expect(PHOTO_ID_RE.test("../secret")).toBe(false);
	});
});
