import type { APIRoute } from "astro";

import { finishSignIn } from "../../lib/guest/guest";
import { guestOAuthClient } from "../../lib/guest/oauth-client";

export const prerender = false;

/** The PDS sends the guest back here; store their verified DID and go back to their page. */
export const GET: APIRoute = async ({ url, session, redirect }) => {
	if (!session) return redirect("/?signin=failed", 303);
	return redirect(await finishSignIn(url.searchParams, guestOAuthClient(url.origin, session), session, url.origin), 303);
};
