import type { APIRoute } from "astro";

import { getGuest } from "../../../lib/guest/guest";
import { PHOTO_ID_RE, photoResponse } from "../../../lib/photo-proxy";
import { callGathering } from "../../../lib/plugin";

/** An invite-only photo, fetched from the gathering plugin as the signed-in guest. See `lib/photo-proxy.ts`. */
export const GET: APIRoute = async ({ params, session, url }) => {
	const id = params.id ?? "";
	if (!PHOTO_ID_RE.test(id)) return new Response("Not found", { status: 404 });
	const guest = await getGuest(session);
	try {
		const result = await callGathering({ guest, method: "GET", path: "photos/file", query: { id }, origin: url.origin });
		return photoResponse(result);
	} catch (error) {
		console.error("photo proxy failed", error);
		return new Response("Photo unavailable", { status: 502, headers: { "cache-control": "no-store" } });
	}
};
