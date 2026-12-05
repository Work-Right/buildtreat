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
 * Comma-separated env list → trimmed, non-empty entries. Attendee DIDs and
 * handles are never committed: they come from the build environment.
 * An empty list means only the first admin can sign up (EmDash's default).
 */
function envList(name) {
	return (process.env[name] ?? "")
		.split(",")
		.map((s) => s.trim())
		.filter(Boolean);
}

export default defineConfig({
	output: "server",
	adapter: cloudflare(),
	integrations: [
		react(), // the EmDash admin is React
		svelte(),
		emdash({
			database: d1({ binding: "DB", session: "auto", coalesce: true }),
			storage: r2({ binding: "MEDIA" }),
			authProviders: [
				atproto({
					allowedDIDs: envList("ATTENDEE_DIDS"),
					allowedHandles: envList("ATTENDEE_HANDLES"),
				}),
			],
			plugins: [
				gatheringPlugin(),
				comailEmail({ from: "hello@buildersretre.at", categories: { gathering: "broadcast" } }),
			],
		}),
	],
	vite: {
		resolve: {
			// One source of truth until cutover: the live site's components, copy and
			// markdown renderer, imported as-is (see emdash/AGENTS.md).
			alias: { $lib: fileURLToPath(new URL("../src/lib", import.meta.url)) },
			// Files under ../src/lib would otherwise resolve these from the root
			// node_modules: two Svelte runtimes break components.
			dedupe: ["svelte", "markdown-it"],
		},
	},
	devToolbar: { enabled: false },
});
