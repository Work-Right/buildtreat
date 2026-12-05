import { redirect } from '@sveltejs/kit';
import type { RequestHandler } from './$types';

/**
 * The attendees' door. The public hero drops its sign-in pill once the
 * retreat starts, so this is the link organizers hand to attendees:
 * signed in → the home page (which shows the invited plan); signed out →
 * the home page with the sign-in sheet open (`?signin`). OAuth returns
 * to `/?signin`, where a signed-in visitor simply sees the page.
 */
export const GET: RequestHandler = ({ locals }) => {
	redirect(303, locals.did ? '/' : '/?signin');
};
