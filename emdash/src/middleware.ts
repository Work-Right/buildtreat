import { defineMiddleware } from "astro:middleware";

import { RETURN_TO_COOKIE, afterCallback, afterLogin, isCallback, isLogin, readCookie } from "./lib/return-to";

/** Send a guest back to where they started signing in (see lib/return-to.ts). */
export const onRequest = defineMiddleware(async (context, next) => {
	const { request, url } = context;
	const secure = !import.meta.env.DEV;

	if (isLogin(request.method, url.pathname)) {
		let returnTo: string | null = null;
		try {
			const body = (await request.clone().json()) as { returnTo?: unknown };
			if (typeof body.returnTo === "string") returnTo = body.returnTo;
		} catch {
			// Unparseable body: the login route rejects it; nothing to remember.
		}
		return afterLogin(await next(), returnTo, url.origin, secure);
	}

	if (isCallback(request.method, url.pathname)) {
		const stored = readCookie(request.headers.get("cookie"), RETURN_TO_COOKIE);
		return afterCallback(await next(), stored, url.origin, secure);
	}

	return next();
});
