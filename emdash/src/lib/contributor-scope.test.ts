import { describe, expect, it } from "vitest";
import { contributorScopeDenial, type ScopeRequest } from "./contributor-scope";

const CONTENT = "/_emdash/api/content/[collection]";
const ENTRY = "/_emdash/api/content/[collection]/[id]";
const req = (over: Partial<ScopeRequest>): ScopeRequest => ({
	method: "POST",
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

	it("leaves reads, anonymous requests and non-collection writes alone", () => {
		expect(contributorScopeDenial(req({ method: "GET" }))).toBeNull();
		expect(contributorScopeDenial(req({ method: "head" }))).toBeNull();
		expect(contributorScopeDenial(req({ role: undefined }))).toBeNull();
		expect(contributorScopeDenial(req({ routePattern: "/_emdash/api/media", collection: undefined }))).toBeNull();
		expect(contributorScopeDenial(req({ routePattern: "/_emdash/api/comments/[collection]/[contentId]" }))).toBeNull();
		expect(contributorScopeDenial(req({ routePattern: "/updates/[id]" }))).toBeNull();
		expect(contributorScopeDenial(req({ routePattern: undefined }))).toBeNull();
	});

	it("closes MCP below Editor", () => {
		expect(contributorScopeDenial(req({ routePattern: "/_emdash/api/mcp", collection: undefined }))).toMatch(/MCP/);
		expect(contributorScopeDenial(req({ routePattern: "/_emdash/api/mcp", collection: undefined, role: 40 }))).toBeNull();
	});
});
