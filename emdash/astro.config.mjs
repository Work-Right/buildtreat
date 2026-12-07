import { fileURLToPath } from "node:url";

import cloudflare from "@astrojs/cloudflare";
import react from "@astrojs/react";
import svelte from "@astrojs/svelte";
import { d1, r2 } from "@emdash-cms/cloudflare";
import { atproto } from "@emdash-cms/auth-atproto";
import { formsPlugin } from "@emdash-cms/plugin-forms";
import { comailEmail } from "@work-right/emdash-plugin-comail";
import { gatheringPlugin } from "@work-right/emdash-plugin-gathering";
import { defineConfig } from "astro/config";
import emdash from "emdash/astro";

import { CONTRIBUTOR_ROLE, signinAllowlist } from "./signin-allowlist.mjs";
import { STANDARD_SITE } from "./src/plugins/standard-site/config.ts";
import { standardSitePlugin } from "./src/plugins/standard-site/descriptor.ts";

/**
 * Atmosphere sign-in (the admin's atproto login): organizers plus contributor
 * DIDs, fixed at build time. Refuses to build a deploy without organizers or a
 * contributor source (see signin-allowlist.mjs).
 */
const signin = signinAllowlist();
if (signin.contributors.length || process.env.EMDASH_REQUIRE_ORGANIZERS === "1") {
	console.log(`[signin] Atmosphere: ${signin.organizers.length} organizer(s), ${signin.contributors.length} contributor(s) from ${signin.contributorSource}`);
}

export default defineConfig({
	output: "server",
	// The live site's static assets (hero art, grain, email images), at the same paths.
	publicDir: fileURLToPath(new URL("../static", import.meta.url)),
	// EMDASH_STATE_DIR moves local dev state (D1, R2, KV) out of the checkout:
	// use it whenever local data holds real registrant PII (cutover rehearsal).
	// EMDASH_CUTOVER=1 binds the real Cloudflare D1/R2 (wrangler.cutover.jsonc).
	adapter: cloudflare({
		...(process.env.EMDASH_STATE_DIR ? { persistState: { path: process.env.EMDASH_STATE_DIR } } : {}),
		...(process.env.EMDASH_CUTOVER === "1" ? { configPath: "./wrangler.cutover.jsonc" } : {}),
	}),
	integrations: [
		react(), // the EmDash admin is React
		svelte(),
		emdash({
			database: d1({ binding: "DB", session: "auto", coalesce: true }),
			storage: r2({ binding: "MEDIA" }),
			// Atmosphere Login is for organizers and contributors reaching the EmDash admin. Guests
			// sign in with the site's own identity-only OAuth (src/lib/guest/).
			// New accounts on the list arrive as Contributor; existing users keep
			// their role (Bryan stays Admin).
			authProviders: [
				atproto({ allowedDIDs: [...signin.organizers, ...signin.contributors], defaultRole: CONTRIBUTOR_ROLE }),
			],
			plugins: [
				// siteGuests: the site's own guest sign-in (src/lib/guest/) passes the
				// verified DID as the caller id to the plugin, in-process only.
				gatheringPlugin({ siteGuests: true }),
				comailEmail({ from: "hello@buildersretre.at", categories: { gathering: "broadcast" } }),
				// EmDash's own forms plugin: public sign-up forms (the future-retreats list on
				// /future-retreats). Submissions are readable by Editors and up only.
				formsPlugin({ defaultSpamProtection: "honeypot" }),
				// The Builders block in the rich-text editor (src/plugins/builders.ts).
				{
					id: "builders",
					version: "0.1.0",
					entrypoint: fileURLToPath(new URL("./src/plugins/builders.ts", import.meta.url)),
					format: "native",
					options: {},
				},
				// Public updates → standard.site records + a Bluesky cross-post, from the
				// site's own account (src/plugins/standard-site/). App password: Admin →
				// Plugins → standard-site.
				standardSitePlugin(
					STANDARD_SITE,
					fileURLToPath(new URL("./src/plugins/standard-site/index.ts", import.meta.url)),
				),
			],
		}),
	],
	vite: {
		// src/middleware.ts closes Atmosphere sign-in until setup is complete
		// when contributors are on the allowlist (no first-admin claims).
		define: { __CONTRIBUTOR_SIGNIN__: JSON.stringify(signin.contributors.length > 0) },
		server: {
			// Dev only: let Vite serve the shared files above this folder (app.css,
			// components, static assets). Nothing else outside emdash/.
			fs: {
				allow: [
					fileURLToPath(new URL(".", import.meta.url)),
					fileURLToPath(new URL("../src", import.meta.url)),
					fileURLToPath(new URL("../static", import.meta.url)),
				],
			},
		},
		resolve: {
			// One source of truth until cutover: the live site's components, copy and
			// markdown renderer, imported as-is (see emdash/AGENTS.md).
			alias: {
				$lib: fileURLToPath(new URL("../src/lib", import.meta.url)),
				// SvelteKit modules the shared components import (see src/shims/).
				"$app/environment": fileURLToPath(new URL("./src/shims/app-environment.ts", import.meta.url)),
				"$app/state": fileURLToPath(new URL("./src/shims/app-state.ts", import.meta.url)),
				"@svelte-atproto/oauth/client": fileURLToPath(new URL("./src/shims/atproto-client.ts", import.meta.url)),
			},
			// Files under ../src/lib would otherwise resolve these from the root
			// node_modules: two Svelte runtimes break components.
			dedupe: ["svelte", "markdown-it"],
		},
	},
	devToolbar: { enabled: false },
});
