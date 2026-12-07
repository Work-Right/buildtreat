/**
 * The standard-site plugin's registration: what `astro.config.mjs` passes to
 * EmDash. Kept apart from `index.ts` so the config doesn't load the runtime.
 */
import type { PluginDescriptor, SettingField } from "emdash";
import type { SiteConfig } from "./sync";

export const PLUGIN_ID = "standard-site";
export const VERSION = "0.1.0";

export const SETTINGS_SCHEMA = {
	appPassword: {
		type: "secret",
		label: "App password",
		description: "An app password for the site's Bluesky account. Records and cross-posts are written to that account's repo.",
	},
} satisfies Record<string, SettingField>;

export const CAPABILITIES = ["network:request", "content:read"] as const satisfies PluginDescriptor["capabilities"];

/** The account's PDS, Bluesky's AppView (verification), and the site itself (images). */
export const allowedHosts = (cfg: SiteConfig): string[] => [new URL(cfg.pds).host, "public.api.bsky.app", new URL(cfg.siteUrl).host];

export function standardSitePlugin(cfg: SiteConfig, entrypoint: string): PluginDescriptor<SiteConfig> {
	return {
		id: PLUGIN_ID,
		version: VERSION,
		entrypoint,
		format: "native",
		options: cfg,
		capabilities: [...CAPABILITIES],
		allowedHosts: allowedHosts(cfg),
		settingsSchema: SETTINGS_SCHEMA,
	};
}
