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

/**
 * Organizer DIDs gate Atmosphere Login, and on a fresh database the first
 * allowed sign-in becomes Admin. A deploy (Workers Builds sets WORKERS_CI) or a
 * cutover session without them would let anyone claim the site, so refuse.
 */
const organizerDIDs = envList("ORGANIZER_DIDS");
if ((process.env.WORKERS_CI || process.env.EMDASH_CUTOVER === "1" || process.env.EMDASH_REQUIRE_ORGANIZERS === "1") && organizerDIDs.length === 0) {
	throw new Error("ORGANIZER_DIDS is empty: refusing to build or run a deployable EmDash site without an admin allowlist.");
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
			// Atmosphere Login is for organizers reaching the EmDash admin. Guests
			// sign in with the site's own identity-only OAuth (src/lib/guest/).
			authProviders: [atproto({ allowedDIDs: organizerDIDs })],
			plugins: [
				// siteGuests: the site's own guest sign-in (src/lib/guest/) passes the
				// verified DID as the caller id to the plugin, in-process only.
				gatheringPlugin({ siteGuests: true }),
				comailEmail({ from: "hello@buildersretre.at", categories: { gathering: "broadcast" } }),
				// The Builders block in the rich-text editor (src/plugins/builders.ts).
				{
					id: "builders",
					version: "0.1.0",
					entrypoint: fileURLToPath(new URL("./src/plugins/builders.ts", import.meta.url)),
					format: "native",
					options: {},
				},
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
