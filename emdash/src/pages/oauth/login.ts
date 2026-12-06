import type { APIRoute } from "astro";

import { isSameOrigin, signIn } from "../../lib/guest/guest";
import { guestOAuthClient } from "../../lib/guest/oauth-client";

export const prerender = false;

/** POST { handle, returnTo? } → { url } to send the browser to the guest's PDS. */
export const POST: APIRoute = async ({ request, url, session }) => {
	if (!isSameOrigin(request, url.origin)) return Response.json({ error: "Forbidden" }, { status: 403 });
	if (!session) return Response.json({ error: "Sessions are unavailable" }, { status: 503 });
	let parsed: unknown;
	try {
		parsed = await request.json();
	} catch {
		return Response.json({ error: "Expected JSON" }, { status: 400 });
	}
	// `null`, arrays and primitives parse fine but aren't a sign-in request.
	if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
		return Response.json({ error: "Expected a JSON object" }, { status: 400 });
	}
	const body = parsed as { handle?: unknown; returnTo?: unknown };
	const result = await signIn(body, guestOAuthClient(url.origin, session), url.origin);
	return result.ok
		? Response.json({ url: result.url })
		: Response.json({ error: result.message }, { status: result.status });
};
