import type { APIRoute } from "astro";

import { getGuest } from "../lib/guest/guest";

/**
 * The attendees' door (the live `routes/attendee`): the hero drops its
 * sign-in pill once the retreat starts, so this is the link organizers hand
 * out. Signed in → the home page; signed out → the home page with the
 * sign-in sheet open (`?signin`).
 */
export const GET: APIRoute = async ({ session, redirect }) =>
	redirect((await getGuest(session)) ? "/" : "/?signin", 303);
