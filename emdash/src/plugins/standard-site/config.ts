/**
 * The site's standard.site setup, shared by `astro.config.mjs` (plugin
 * registration) and the pages that link the records (`<link rel>` tags,
 * `/.well-known/site.standard.publication`).
 */
import type { SiteConfig } from "./sync";

export const STANDARD_SITE: SiteConfig = {
	// Exactly the canonical origin: Bluesky's AppView checks url + path against the page URL.
	siteUrl: "https://buildersretre.at",
	name: "Atmospheric Builders’ Retreat",
	description: "Updates from the Atmospheric Builders’ Retreat, four days in the desert for atproto builders.",
	// @buildersretre.at, the site's own account; its PDS hosts the records.
	did: "did:plc:vptcmdzosgrnra7rwslui7yh",
	pds: "https://blacksky.app",
	collection: "updates",
	defaultCover: "/media/standard-site-cover.jpg",
};
