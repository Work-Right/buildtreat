import { describe, expect, it, vi } from "vitest";

import { formIsOpen, type PublicRouteHandler } from "./future-form";

const ORIGIN = "https://example.test";

describe("formIsOpen", () => {
	it("is open for an active form, asking the forms plugin's definition route by slug", async () => {
		const handler = vi.fn<PublicRouteHandler>(async () => ({ success: true, data: { status: "active", slug: "future-retreats" } }));
		expect(await formIsOpen(handler, "future-retreats", ORIGIN)).toBe(true);
		const [pluginId, method, path, request] = handler.mock.calls[0]!;
		expect([pluginId, method, path]).toEqual(["emdash-forms", "POST", "/definition"]);
		expect(await request.json()).toEqual({ id: "future-retreats" });
	});

	it("is closed for a paused, missing or malformed form", async () => {
		for (const payload of [
			{ success: true, data: { status: "paused" } },
			{ success: false, error: { code: "NOT_FOUND" } },
			{ success: true, data: null },
			null,
			"nope",
		]) {
			expect(await formIsOpen(async () => payload, "future-retreats", ORIGIN)).toBe(false);
		}
	});

	it("is closed without a dispatcher or when the plugin throws", async () => {
		expect(await formIsOpen(undefined, "future-retreats", ORIGIN)).toBe(false);
		const error = vi.spyOn(console, "error").mockImplementation(() => {});
		expect(
			await formIsOpen(async () => {
				throw new Error("boom");
			}, "future-retreats", ORIGIN),
		).toBe(false);
		error.mockRestore();
	});
});
