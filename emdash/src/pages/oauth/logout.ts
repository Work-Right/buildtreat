import type { APIRoute } from "astro";

import { isSameOrigin, signOut } from "../../lib/guest/guest";

export const prerender = false;

/**
 * POST: end the guest session (EmDash admin sessions are separate), and tell
 * the browser to drop its HTTP cache for this site, so invite-only photos it
 * kept (`private, max-age=300`) aren't left behind on a shared device.
 */
export const POST: APIRoute = async ({ request, url, session }) => {
	if (!isSameOrigin(request, url.origin)) return Response.json({ error: "Forbidden" }, { status: 403 });
	if (session) await signOut(session);
	return Response.json({ ok: true }, { headers: { "clear-site-data": '"cache"', "cache-control": "no-store" } });
};
