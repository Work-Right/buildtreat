/**
 * standard.site verification: the publication's at:// URI for this domain
 * (src/plugins/standard-site/). Bluesky reads the `<link rel>` tags instead,
 * but the spec asks for this and other readers check it.
 */
import type { APIRoute } from "astro";
import { STANDARD_SITE } from "../../plugins/standard-site/config";
import { publicationUri } from "../../plugins/standard-site/records";

export const GET: APIRoute = () =>
	new Response(publicationUri(STANDARD_SITE.did), {
		headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "public, max-age=3600" },
	});
