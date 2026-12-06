import { fileURLToPath } from "node:url";

import cloudflare from "@astrojs/cloudflare";
import react from "@astrojs/react";
import svelte from "@astrojs/svelte";
import { d1, r2 } from "@emdash-cms/cloudflare";
import { atproto } from "@emdash-cms/auth-atproto";
import { comailEmail } from "@work-right/emdash-plugin-comail";
import { gatheringPlugin } from "@work-right/emdash-plugin-gathering";
import { defineConfig } from "astro/config";
import emdash from "emdash/astro";

/**
 * Comma-separated env list → trimmed, non-empty entries. Organizer DIDs are
 * never committed: they come from the build environment. An empty list means
 * only the first admin can sign up (EmDash's default).
 */
function envList(name) {
	return (process.env[name] ?? "")
		.split(",")
		.map((s) => s.trim())
		.filter(Boolean);
}

export default defineConfig({
	output: "server",
	// The live site's static assets (hero art, grain, email images), at the same paths.
	publicDir: fileURLToPath(new URL("../static", import.meta.url)),
	// EMDASH_STATE_DIR moves local dev state (D1, R2, KV) out of the checkout.
	// Use it whenever local data holds real registrant PII (cutover rehearsal).
	adapter: cloudflare(process.env.EMDASH_STATE_DIR ? { persistState: { path: process.env.EMDASH_STATE_DIR } } : {}),
	integrations: [
		react(), // the EmDash admin is React
		svelte(),
		emdash({
			database: d1({ binding: "DB", session: "auto", coalesce: true }),
			storage: r2({ binding: "MEDIA" }),
			// Atmosphere Login is for organizers reaching the EmDash admin. Guests
			// sign in with the site's own identity-only OAuth (src/lib/guest/).
			authProviders: [atproto({ allowedDIDs: envList("ORGANIZER_DIDS") })],
			plugins: [
				// siteGuests: the site's own guest sign-in (src/lib/guest/) passes the
				// verified DID as the caller id to the plugin, in-process only.
				gatheringPlugin({ siteGuests: true }),
				comailEmail({ from: "hello@buildersretre.at", categories: { gathering: "broadcast" } }),
			],
		}),
	],
	vite: {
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
