/**
 * The site's photo proxy (`/media/site/[id]`): turns the gathering plugin's
 * `photos/file` result into the browser's response.
 *
 * The plugin route is private (EmDash wants `X-EmDash-Request: 1`, which an
 * `<img src>` can't send), so the page calls it in-process as the signed-in
 * guest and the plugin re-checks visibility on every request. Anything the
 * viewer may not see is a 404, the same as a photo that doesn't exist.
 */
import { type PluginResult, isRawPluginResponse } from "./plugin";

/** A photo id: the plugin's lowercase UUID (as its own check). Anything else never reaches the plugin. */
export const PHOTO_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/**
 * Personalized bytes: the guest's browser may keep them for five minutes (the
 * live site's value, which bounds how long a revoked guest keeps a photo),
 * shared caches never. Sign-out clears the browser cache (`oauth/logout`).
 */
export const PHOTO_CACHE_CONTROL = "private, max-age=300";

const notFound = () =>
	new Response("Not found", { status: 404, headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" } });

export function photoResponse(result: PluginResult<unknown>): Response {
	if (!result.success) {
		const status = result.status ?? 500;
		if (status === 401 || status === 403 || status === 404) return notFound();
		console.error("photo proxy: plugin failed", result.error?.code);
		return new Response("Photo unavailable", { status: 502, headers: { "cache-control": "no-store" } });
	}
	const raw = result.data;
	if (!isRawPluginResponse(raw)) {
		console.error("photo proxy: not a raw response");
		return new Response("Photo unavailable", { status: 502, headers: { "cache-control": "no-store" } });
	}
	// Unseen and denied look the same as missing, whichever layer answered.
	if (raw.status === 401 || raw.status === 403 || raw.status === 404) return notFound();
	if (raw.status !== 200 || raw.body?.kind !== "bytes") {
		return new Response("Photo unavailable", { status: raw.status >= 400 ? raw.status : 502, headers: { "cache-control": "no-store" } });
	}
	const contentType = raw.headers.find(([name]) => name.toLowerCase() === "content-type")?.[1];
	// Only the types the plugin stores; anything else is refused rather than served.
	if (!contentType || !/^image\/(jpeg|png|webp)$/i.test(contentType)) {
		console.error("photo proxy: unexpected content type");
		return new Response("Photo unavailable", { status: 502, headers: { "cache-control": "no-store" } });
	}
	return new Response(new Uint8Array(raw.body.value), {
		status: 200,
		headers: {
			"content-type": contentType,
			"cache-control": PHOTO_CACHE_CONTROL,
			"x-content-type-options": "nosniff",
		},
	});
}
