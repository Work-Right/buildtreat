import type { APIRoute } from "astro";

import { clientMetadata } from "../../lib/guest/guest";

export const prerender = false;

/** Guest sign-in's public client metadata (its client_id points here). */
export const GET: APIRoute = ({ url }) =>
	new Response(JSON.stringify(clientMetadata(url.origin)), {
		headers: { "content-type": "application/json", "cache-control": "public, max-age=3600" },
	});
