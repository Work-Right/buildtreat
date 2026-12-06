import type { APIRoute } from "astro";

import { isSameOrigin, signOut } from "../../lib/guest/guest";

export const prerender = false;

/** POST: end the guest session (EmDash admin sessions are separate). */
export const POST: APIRoute = async ({ request, url, session }) => {
	if (!isSameOrigin(request, url.origin)) return Response.json({ error: "Forbidden" }, { status: 403 });
	if (session) await signOut(session);
	return Response.json({ ok: true });
};
