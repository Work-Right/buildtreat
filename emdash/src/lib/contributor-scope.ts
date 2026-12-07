/**
 * Keeps Contributors and Authors to the `updates` collection.
 *
 * EmDash's roles aren't per collection: a Contributor may create drafts in any
 * collection. This site only wants guest posts in Updates, so below Editor a
 * write to EmDash's API is refused before its handler runs unless it's one of:
 * - a route whose `[collection]` is `updates`;
 * - media (upload, replace, their own files);
 * - their own sign-in and credentials (`auth/`);
 * - visitor comments, which have their own rules.
 * Everything else fails closed: a route that edits content by another key
 * (`revisions/[revisionId]/restore`, MCP) or one a future EmDash adds is
 * refused rather than trusted. Reads stay open; the admin needs them.
 *
 * Matching uses Astro's resolved route and its decoded `collection` param, not
 * the raw path, so an encoded or doubled-slash URL can't slip past.
 */

/** Collections people below Editor may write to. */
export const CONTRIBUTOR_COLLECTIONS: ReadonlySet<string> = new Set(["updates"]);

/** EmDash's Editor level: from here up, nothing is narrowed. */
export const EDITOR_ROLE = 40;

const API = "/_emdash/api/";
const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

/** Non-collection write routes open below Editor (route-pattern prefixes, or exact). */
const OPEN_ROUTES = ["/_emdash/api/auth/", "/_emdash/api/media", "/_emdash/api/comments/"];

const isOpen = (route: string) =>
	OPEN_ROUTES.some((open) => (open.endsWith("/") ? route.startsWith(open) : route === open || route.startsWith(`${open}/`)));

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
	if (isOpen(route)) return null;
	if (collection !== undefined && CONTRIBUTOR_COLLECTIONS.has(collection)) return null;
	return "Contributors can only write in Updates.";
}
