/**
 * Keeps Contributors and Authors to the `updates` collection.
 *
 * EmDash's roles aren't per collection: a Contributor may create drafts in any
 * collection. This site only wants guest posts in Updates, so below Editor a
 * write to EmDash's API is refused before its handler runs unless it's one of:
 * - a route whose `[collection]` is `updates`;
 * - media (EmDash's own checks keep deletes and replaces to their own files,
 *   and folders to Editors);
 * - sign-in and credentials (`auth/`: self-service, plus flows that run
 *   before anyone is signed in);
 * - visitor comments, which have their own rules;
 * - the forms plugin's two public routes (`submit`, `definition`), which any
 *   visitor may call: a signed-in Contributor filling in a public form isn't
 *   writing content.
 * Everything else fails closed: a route that edits content by another key
 * (`revisions/[revisionId]/restore`, MCP) or one a future EmDash adds is
 * refused rather than trusted. Reads stay open; the admin needs them.
 *
 * Matching uses Astro's resolved route and its decoded `collection` param, not
 * the raw path, so an encoded or doubled-slash URL can't slip past. With no
 * resolved route, an unsafe request whose normalized path is under the API is
 * refused too.
 */
import { normalizePath } from "./setup-guard";

/** Collections people below Editor may write to. */
export const CONTRIBUTOR_COLLECTIONS: ReadonlySet<string> = new Set(["updates"]);

/** EmDash's Editor level: from here up, nothing is narrowed. */
export const EDITOR_ROLE = 40;

const API = "/_emdash/api/";
const DENIED = "Contributors can only write in Updates.";
const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

/** Non-collection write routes open below Editor (route-pattern prefixes, or exact). */
const OPEN_ROUTES = ["/_emdash/api/auth/", "/_emdash/api/media", "/_emdash/api/comments/"];

/** EmDash's plugin route and the plugin routes on it open below Editor (exact `pluginId` → paths). */
const PLUGIN_ROUTE = "/_emdash/api/plugins/[pluginid]/[...path]";
const OPEN_PLUGIN_ROUTES: Readonly<Record<string, ReadonlySet<string>>> = {
	"emdash-forms": new Set(["submit", "definition"]),
};

const isOpen = (route: string) =>
	OPEN_ROUTES.some((open) => (open.endsWith("/") ? route.startsWith(open) : route === open || route.startsWith(`${open}/`)));

export interface ScopeRequest {
	method: string;
	/** The request path, for when no route resolved. */
	path: string;
	/** Astro's matched route, e.g. `/_emdash/api/content/[collection]/[id]`. */
	routePattern: string | undefined;
	/** The decoded `collection` route param, when the route has one. */
	collection: string | undefined;
	/** The signed-in user's role level, or undefined when nobody is signed in. */
	role: number | undefined;
	/** The decoded `pluginId` and `path` params, on EmDash's plugin route. */
	pluginId?: string;
	pluginPath?: string;
}

/** Why the request is refused, or null when it may go on to EmDash. */
export function contributorScopeDenial({ method, path, routePattern, collection, role, pluginId, pluginPath }: ScopeRequest): string | null {
	if (role === undefined || role >= EDITOR_ROLE) return null;
	if (SAFE_METHODS.has(method.toUpperCase())) return null;
	if (routePattern === undefined) {
		const normalized = normalizePath(path);
		return normalized === null || `${normalized}/`.startsWith(API) ? DENIED : null;
	}
	const route = routePattern.toLowerCase();
	if (!route.startsWith(API)) return null;
	if (isOpen(route)) return null;
	if (route === PLUGIN_ROUTE && pluginId !== undefined && pluginPath !== undefined && Object.hasOwn(OPEN_PLUGIN_ROUTES, pluginId) && OPEN_PLUGIN_ROUTES[pluginId]!.has(pluginPath)) return null;
	if (collection !== undefined && CONTRIBUTOR_COLLECTIONS.has(collection)) return null;
	return DENIED;
}
