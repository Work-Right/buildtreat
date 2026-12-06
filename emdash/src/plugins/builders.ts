/**
 * The Builders block: a site-local native EmDash plugin that adds "Builders"
 * to the rich-text editor's slash menu. It only declares the block; the site
 * renders it (`lib/body.ts` → `$lib/markdown/builders`) as people cards with
 * appview avatars and verified handles.
 *
 * The block stores `{ _type: "builders", people: "<lines>" }`, one person per
 * line: `@handle (Name) — bio` (or a DID). Name and bio are optional; without
 * a bio the card uses the person's Bluesky bio.
 *
 * Registered inline in `astro.config.mjs` (keep its id and version in step).
 * No capabilities, hooks, routes or storage: nothing here runs at request time.
 */
import { definePlugin } from "emdash";

export const PLUGIN_ID = "builders";
export const VERSION = "0.1.0";

export const BUILDERS_BLOCK_CONFIG = {
	type: "builders",
	label: "Builders",
	icon: "link-external",
	description: "People cards: one @handle per line, with optional (Name) and — bio",
	category: "Sections",
	fields: [
		{
			type: "text_input",
			action_id: "people",
			label: "People, one per line",
			placeholder: "@alice.bsky.social (Alice) — Builds the thing",
			multiline: true,
		},
	],
} as const;

export function createPlugin() {
	return definePlugin({
		id: PLUGIN_ID,
		version: VERSION,
		admin: { portableTextBlocks: [{ ...BUILDERS_BLOCK_CONFIG, fields: [...BUILDERS_BLOCK_CONFIG.fields] }] },
	});
}

export default createPlugin;
