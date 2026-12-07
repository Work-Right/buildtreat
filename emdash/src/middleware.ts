import { defineMiddleware } from "astro:middleware";
import { OptionsRepository } from "emdash";

import { blockForSetup, SETUP_BLOCKED_URL } from "./lib/setup-guard";

/** Set in astro.config.mjs: this build's Atmosphere allowlist includes contributors. */
declare const __CONTRIBUTOR_SIGNIN__: boolean;

// Runs after EmDash's own middleware (order "pre"), so locals.emdash is set.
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
	return next();
});
