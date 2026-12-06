import type { APIRoute } from "astro";

import { getGuest, isSameOrigin } from "../../lib/guest/guest";
import { callGathering, failureStatus } from "../../lib/plugin";

export const prerender = false;

/** POST `{ email }` from the status strip: joins the gathering plugin's waitlist as the signed-in guest. */
export const POST: APIRoute = async ({ request, url, session }) => {
	if (!isSameOrigin(request, url.origin)) return Response.json({ error: "Forbidden" }, { status: 403 });
	const guest = await getGuest(session);
	if (!guest) return Response.json({ error: "Sign in with your atproto account." }, { status: 401 });
	let body: unknown;
	try {
		body = await request.json();
	} catch {
		return Response.json({ error: "Expected JSON" }, { status: 400 });
	}
	const email = (body as { email?: unknown } | null)?.email;
	if (typeof email !== "string") return Response.json({ error: "Enter your email." }, { status: 400 });
	const result = await callGathering<{ waitlist: "none" | "member" }>({
		guest,
		method: "POST",
		path: "waitlist/join",
		body: { email },
		origin: url.origin,
	});
	return result.success
		? Response.json({ waitlist: result.data.waitlist })
		: Response.json({ error: result.error?.message ?? "Something went wrong" }, { status: failureStatus(result) });
};
