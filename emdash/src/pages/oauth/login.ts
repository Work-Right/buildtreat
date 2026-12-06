import type { APIRoute } from "astro";

import { isSameOrigin, signIn } from "../../lib/guest/guest";
import { guestOAuthClient } from "../../lib/guest/oauth-client";

export const prerender = false;

/** POST { handle, returnTo? } → { url } to send the browser to the guest's PDS. */
export const POST: APIRoute = async ({ request, url, session }) => {
	if (!isSameOrigin(request, url.origin)) return Response.json({ error: "Forbidden" }, { status: 403 });
	if (!session) return Response.json({ error: "Sessions are unavailable" }, { status: 503 });
	let body: { handle?: unknown; returnTo?: unknown };
	try {
		body = (await request.json()) as typeof body;
	} catch {
		return Response.json({ error: "Expected JSON" }, { status: 400 });
	}
	const result = await signIn(body, guestOAuthClient(url.origin, session), url.origin);
	return result.ok
		? Response.json({ url: result.url })
		: Response.json({ error: result.message }, { status: result.status });
};
