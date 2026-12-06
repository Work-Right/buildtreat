import type { APIRoute } from "astro";

/**
 * The old site's organizer console lived at `/organizer`. Its replacement is
 * the EmDash admin (the gathering plugin's pages), so old bookmarks land there.
 */
export const GET: APIRoute = ({ redirect }) => redirect("/_emdash/admin", 301);
