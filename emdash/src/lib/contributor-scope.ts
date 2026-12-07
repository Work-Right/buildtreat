/**
 * Keeps Contributors and Authors to the `updates` collection.
 *
 * EmDash's roles aren't per collection: a Contributor may create drafts in any
 * collection. This site only wants guest posts in Updates, so below Editor
 * every write to another collection is refused before EmDash's handler runs.
 * Reads stay open (the admin lists collections and loads entries), and so do
 * writes that aren't about a collection (media upload, their own credentials).
 *
 * Matching uses Astro's resolved route and its decoded `collection` param, not
 * the raw path, so an encoded or doubled-slash URL can't slip past.
 */

/** Collections people below Editor may write to. */
export const CONTRIBUTOR_COLLECTIONS: ReadonlySet<string> = new Set(["updates"]);

/** EmDash's Editor level: from here up, every collection is open. */
export const EDITOR_ROLE = 40;

const API = "/_emdash/api/";
const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);
/** Visitor comments are their own permission, open to anyone signed in. */
const COMMENTS = "/_emdash/api/comments/";
/** MCP edits any collection through one endpoint, so it's Editor-and-up only. */
const MCP = "/_emdash/api/mcp";

export interface ScopeRequest {
	method: string;
	/** Astro's matched route, e.g. `/_emdash/api/content/[collection]/[id]`. */
	routePattern: string | undefined;
	/** The decoded `collection` route param, when the route has one. */
	collection: string | undefined;
	/** The signed-in user's role level, or undefined when nobody is signed in. */
	role: number | undefined;
}

/** Why the request is refused, or null when it may go on to EmDash. */
export function contributorScopeDenial({ method, routePattern, collection, role }: ScopeRequest): string | null {
	if (role === undefined || role >= EDITOR_ROLE) return null;
	if (SAFE_METHODS.has(method.toUpperCase())) return null;
	const route = routePattern?.toLowerCase();
	if (!route?.startsWith(API)) return null;
	if (route === MCP || route.startsWith(`${MCP}/`)) return "MCP access needs the Editor role.";
	if (route.startsWith(COMMENTS)) return null;
	if (collection !== undefined && !CONTRIBUTOR_COLLECTIONS.has(collection)) {
		return "Contributors can only write in Updates.";
	}
	return null;
}
