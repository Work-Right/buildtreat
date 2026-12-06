/**
 * Stand-in for SvelteKit's `$app/state`. The shared photo components read
 * `page.url` only when `dev` is true (see app-environment.ts), which it never
 * is here; the getter still returns a real URL so nothing can crash.
 */
export const page = {
	get url(): URL {
		return new URL(typeof location !== "undefined" ? location.href : "http://localhost/");
	},
};
