import { describe, expect, it } from "vitest";
import { contributorScopeDenial, type ScopeRequest } from "./contributor-scope";

const CONTENT = "/_emdash/api/content/[collection]";
const ENTRY = "/_emdash/api/content/[collection]/[id]";
const req = (over: Partial<ScopeRequest>): ScopeRequest => ({
	method: "POST",
	path: "/_emdash/api/content/retreat_sections",
	routePattern: CONTENT,
	collection: "retreat_sections",
	role: 20,
	...over,
});

describe("contributorScopeDenial", () => {
	it("refuses a Contributor writing outside Updates", () => {
		expect(contributorScopeDenial(req({}))).toMatch(/only write in Updates/);
		expect(contributorScopeDenial(req({ method: "put", routePattern: ENTRY }))).not.toBeNull();
		expect(contributorScopeDenial(req({ method: "DELETE", routePattern: `${ENTRY}/publish` }))).not.toBeNull();
		expect(contributorScopeDenial(req({ routePattern: "/_emdash/api/visual-editing/content/[collection]/[id]/publish" }))).not.toBeNull();
	});

	it("lets a Contributor write in Updates", () => {
		expect(contributorScopeDenial(req({ collection: "updates" }))).toBeNull();
		expect(contributorScopeDenial(req({ collection: "updates", method: "PUT", routePattern: ENTRY }))).toBeNull();
	});

	it("matches the collection exactly", () => {
		expect(contributorScopeDenial(req({ collection: "Updates" }))).not.toBeNull();
		expect(contributorScopeDenial(req({ collection: "updates " }))).not.toBeNull();
	});

	it("applies to Authors too, not to Editors or Admins", () => {
		expect(contributorScopeDenial(req({ role: 30 }))).not.toBeNull();
		expect(contributorScopeDenial(req({ role: 40 }))).toBeNull();
		expect(contributorScopeDenial(req({ role: 50 }))).toBeNull();
	});

	it("fails closed on writes that aren't about a collection", () => {
		const write = (routePattern: string) => contributorScopeDenial(req({ routePattern, collection: undefined }));
		expect(write("/_emdash/api/revisions/[revisionId]/restore")).not.toBeNull();
		expect(write("/_emdash/api/mcp")).not.toBeNull();
		expect(write("/_emdash/api/plugins/[pluginId]/[...path]")).not.toBeNull();
		expect(write("/_emdash/api/mediafolder")).not.toBeNull();
		expect(write("/_emdash/api/some-future-route")).not.toBeNull();
	});

	it("lets anyone use the forms plugin's public routes, and nothing else of it", () => {
		const plugin = (pluginId: string, pluginPath: string) =>
			contributorScopeDenial(req({ routePattern: "/_emdash/api/plugins/[pluginId]/[...path]", collection: undefined, pluginId, pluginPath }));
		expect(plugin("emdash-forms", "submit")).toBeNull();
		expect(plugin("emdash-forms", "definition")).toBeNull();
		expect(plugin("emdash-forms", "forms/create")).not.toBeNull();
		expect(plugin("emdash-forms", "submissions/export")).not.toBeNull();
		expect(plugin("emdash-forms", "submit/")).not.toBeNull();
		expect(plugin("gathering", "submit")).not.toBeNull();
		// The params count only on the plugin route itself.
		expect(contributorScopeDenial(req({ routePattern: "/_emdash/api/mcp", collection: undefined, pluginId: "emdash-forms", pluginPath: "submit" }))).not.toBeNull();
	});

	it("leaves reads, anonymous requests and the open writes alone", () => {
		expect(contributorScopeDenial(req({ method: "GET" }))).toBeNull();
		expect(contributorScopeDenial(req({ method: "head" }))).toBeNull();
		expect(contributorScopeDenial(req({ role: undefined }))).toBeNull();
		for (const route of ["/_emdash/api/media", "/_emdash/api/media/[id]/upload", "/_emdash/api/auth/passkey/[id]", "/_emdash/api/auth/logout"]) {
			expect(contributorScopeDenial(req({ routePattern: route, collection: undefined }))).toBeNull();
		}
		expect(contributorScopeDenial(req({ routePattern: "/_emdash/api/comments/[collection]/[contentId]" }))).toBeNull();
		expect(contributorScopeDenial(req({ routePattern: "/updates/[id]" }))).toBeNull();
		expect(contributorScopeDenial(req({ routePattern: undefined, path: "/updates/x" }))).toBeNull();
	});

	it("refuses an API write when no route resolved", () => {
		for (const path of ["/_emdash/api/content/x", "//_emdash//api/x", "/_EMDASH/api/x", "/_emdash/api", "/%E0%A4%A"]) {
			expect(contributorScopeDenial(req({ routePattern: undefined, path }))).not.toBeNull();
		}
		expect(contributorScopeDenial(req({ routePattern: undefined, method: "GET" }))).toBeNull();
	});

	it("leaves MCP to Editors and up", () => {
		expect(contributorScopeDenial(req({ routePattern: "/_emdash/api/mcp", collection: undefined, role: 40 }))).toBeNull();
	});
});
