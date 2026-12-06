/**
 * Stand-in for SvelteKit's `$app/environment` so the live site's components
 * render in Astro. `dev` is always false: the only shared user is
 * `$lib/site/photo-src.ts`, whose dev-only `?preview` path is SvelteKit's.
 */
export const dev = false;
export const browser = typeof window !== "undefined";
export const building = false;
export const version = "emdash";
