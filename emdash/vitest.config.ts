import { fileURLToPath } from "node:url";

import { defineConfig } from "vitest/config";

export default defineConfig({
	resolve: {
		alias: {
			$lib: fileURLToPath(new URL("../src/lib", import.meta.url)),
			"$app/environment": fileURLToPath(new URL("./src/shims/app-environment.ts", import.meta.url)),
			"$app/state": fileURLToPath(new URL("./src/shims/app-state.ts", import.meta.url)),
			"@svelte-atproto/oauth/client": fileURLToPath(new URL("./src/shims/atproto-client.ts", import.meta.url)),
		},
		dedupe: ["svelte", "markdown-it"],
	},
	test: { environment: "node", include: ["src/**/*.test.ts"] },
});
