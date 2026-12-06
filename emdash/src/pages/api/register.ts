import type { APIRoute } from "astro";

import { getGuest, isSameOrigin } from "../../lib/guest/guest";
import { callGathering, failureStatus } from "../../lib/plugin";

export const prerender = false;

/** POST from the registration form: forwards to the gathering plugin's `register` route as the signed-in guest. */
export const POST: APIRoute = async ({ request, url, session }) => {
	if (!isSameOrigin(request, url.origin)) return Response.json({ error: "Forbidden" }, { status: 403 });
	const guest = await getGuest(session);
	if (!guest) return Response.json({ error: "Sign in with your atproto account." }, { status: 401 });
	let body: unknown = {};
	try {
		body = await request.json();
	} catch {
		return Response.json({ error: "Expected JSON" }, { status: 400 });
	}
	const result = await callGathering({ guest, method: "POST", path: "register", body, origin: url.origin });
	return result.success
		? Response.json(result.data)
		: Response.json(
				{ error: result.error?.message ?? "Something went wrong", details: result.error?.details ?? null },
				{ status: failureStatus(result) },
			);
};
