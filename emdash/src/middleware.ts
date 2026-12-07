import { defineMiddleware } from "astro:middleware";
import { OptionsRepository } from "emdash";

import { contributorScopeDenial } from "./lib/contributor-scope";
import { blockForSetup, SETUP_BLOCKED_URL } from "./lib/setup-guard";

/** Set in astro.config.mjs: this build's Atmosphere allowlist includes contributors. */
declare const __CONTRIBUTOR_SIGNIN__: boolean;

// Runs after EmDash's own middleware (order "pre"), so locals.emdash and
// locals.user are set.
export const onRequest = defineMiddleware(async (context, next) => {
	const blocked = await blockForSetup({
		path: context.url.pathname,
		routePattern: context.routePattern,
		contributorSignin: __CONTRIBUTOR_SIGNIN__,
		readSetupComplete: async () => {
			const db = context.locals.emdash?.db;
			if (!db) throw new Error("EmDash database unavailable");
			return new OptionsRepository(db).get("emdash:setup_complete");
		},
	});
	if (blocked) return context.redirect(SETUP_BLOCKED_URL, 302);

	const denial = contributorScopeDenial({
		method: context.request.method,
		path: context.url.pathname,
		routePattern: context.routePattern,
		collection: typeof context.params.collection === "string" ? context.params.collection : undefined,
		role: context.locals.user?.role,
		pluginId: typeof context.params.pluginId === "string" ? context.params.pluginId : undefined,
		pluginPath: typeof context.params.path === "string" ? context.params.path : undefined,
	});
	if (denial) return Response.json({ error: { code: "FORBIDDEN", message: denial } }, { status: 403 });
	return next();
});
