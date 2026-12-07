/**
 * standard-site: publishes public updates to the Atmosphere from the site's
 * own account, as standard.site records plus a Bluesky cross-post per update.
 * A site-local native plugin, modeled on EmDash's official
 * `@emdash-cms/plugin-atproto` (MIT) but writing what Bluesky's standard.site
 * card needs (see AGENTS.md here).
 *
 * Admin → Plugins → standard-site holds the app password (encrypted). Until
 * it's set, every hook is a no-op.
 */
import { env } from "cloudflare:workers";
import { definePlugin, type PluginContext } from "emdash";
import { allowedHosts, CAPABILITIES, PLUGIN_ID, SETTINGS_SCHEMA, VERSION } from "./descriptor";
import { type SiteConfig, Syncer, toEntry } from "./sync";
import { type D1Like, writerResolver } from "./writers";

const RETRY_TASK = "crosspost-retry";

async function syncerFor(ctx: PluginContext, cfg: SiteConfig): Promise<Syncer | null> {
	const appPassword = (await ctx.settings.get<string>("appPassword"))?.trim();
	if (!appPassword || !ctx.http) return null;
	return new Syncer({ http: ctx.http, kv: ctx.kv, log: ctx.log, appPassword, writerDid: writerResolver((env as unknown as { DB?: D1Like }).DB, cfg.collection) }, cfg);
}

/** Keep the retry cron running exactly while something is pending. */
async function scheduleRetry(ctx: PluginContext, s: Syncer): Promise<void> {
	if (!ctx.cron) return;
	if ((await s.pending()).length) await ctx.cron.schedule(RETRY_TASK, { schedule: "* * * * *" });
	else await ctx.cron.cancel(RETRY_TASK);
}

const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));

export function createPlugin(cfg: SiteConfig) {
	const ours = (collection: string) => collection === cfg.collection;

	/** A newly published entry: put its document and queue the first cross-post. */
	const publish = async (ctx: PluginContext, content: Record<string, unknown>) => {
		const s = await syncerFor(ctx, cfg);
		const entry = toEntry(content);
		if (!s || !entry) return;
		try {
			await s.publish(entry, { crosspost: true });
		} catch (e) {
			ctx.log.error("standard-site: publish failed (the retry cron tries again)", { id: entry.id, error: errorText(e) });
		}
		await scheduleRetry(ctx, s).catch((e) => ctx.log.error("standard-site: scheduling the retry failed", { error: errorText(e) }));
	};

	const withdraw = async (ctx: PluginContext, id: string) => {
		const s = await syncerFor(ctx, cfg);
		if (!s) return;
		try {
			await s.withdraw(id);
			await scheduleRetry(ctx, s);
		} catch (e) {
			ctx.log.error("standard-site: withdraw failed", { id, error: errorText(e) });
		}
	};

	return definePlugin({
		id: PLUGIN_ID,
		version: VERSION,
		capabilities: [...CAPABILITIES],
		allowedHosts: allowedHosts(cfg),
		admin: { settingsSchema: SETTINGS_SCHEMA },
		hooks: {
			"content:afterPublish": {
				timeout: 30_000,
				handler: async (event, ctx) => {
					if (ours(event.collection)) await publish(ctx, event.content);
				},
			},
			// Edits to a live update refresh its document. Only entries already
			// published here: afterPublish runs deferred, so creating state here
			// could beat it and skip the first cross-post. Updates live before
			// the plugin come in through the backfill route.
			"content:afterSave": {
				timeout: 30_000,
				handler: async (event, ctx) => {
					const c = event.content;
					if (!ours(event.collection) || c.status !== "published" || c.draftRevisionId) return;
					const s = await syncerFor(ctx, cfg);
					const entry = toEntry(c);
					if (!s || !entry) return;
					try {
						await s.refresh(entry);
					} catch (e) {
						ctx.log.error("standard-site: refresh failed", { id: entry.id, error: errorText(e) });
					}
				},
			},
			"content:afterUnpublish": {
				timeout: 30_000,
				handler: async (event, ctx) => {
					if (ours(event.collection) && typeof event.content.id === "string") await withdraw(ctx, event.content.id);
				},
			},
			"content:afterDelete": {
				timeout: 30_000,
				handler: async (event, ctx) => {
					if (ours(event.collection)) await withdraw(ctx, event.id);
				},
			},
			cron: {
				timeout: 60_000,
				handler: async (event, ctx) => {
					if (event.name !== RETRY_TASK) return;
					const s = await syncerFor(ctx, cfg);
					if (!s || !ctx.content) return;
					for (const id of await s.pending()) {
						try {
							const item = await ctx.content.get(cfg.collection, id);
							const entry = item && item.status === "published" ? toEntry({ ...item }) : null;
							const state = await s.state(id);
							// publish, not just tryCrosspost: it also re-puts a document
							// whose first write failed (idempotent otherwise).
							if (!entry || !state) await s.withdraw(id);
							else await s.publish(entry, { crosspost: true });
						} catch (e) {
							ctx.log.error("standard-site: retry failed", { id, error: errorText(e) });
						}
					}
					await scheduleRetry(ctx, s);
				},
			},
		},
		routes: {
			/** Admin: the publication URI and each update's cross-post state. */
			status: {
				handler: async (ctx) => {
					const s = await syncerFor(ctx, cfg);
					const entries = await ctx.kv.list("entry:");
					return {
						configured: s !== null,
						publication: s?.publicationUri() ?? null,
						entries: entries.map((e: { key: string; value: unknown }) => ({ id: e.key.slice("entry:".length), ...(e.value as object) })),
					};
				},
			},
			/** Admin: publish every live update's document, without cross-posting any. */
			backfill: {
				handler: async (ctx) => {
					const s = await syncerFor(ctx, cfg);
					if (!s || !ctx.content) return { ok: false, error: "Set the app password first." };
					const done: string[] = [];
					const failed: Array<{ id: string; error: string }> = [];
					let cursor: string | undefined;
					do {
						const page = await ctx.content.list(cfg.collection, { limit: 50, ...(cursor ? { cursor } : {}) });
						for (const item of page.items) {
							const entry = item.status === "published" ? toEntry({ ...item }) : null;
							if (!entry) continue;
							try {
								await s.publish(entry, { crosspost: false });
								done.push(entry.id);
							} catch (e) {
								failed.push({ id: entry.id, error: errorText(e) });
							}
						}
						cursor = page.hasMore ? page.cursor : undefined;
					} while (cursor);
					return { ok: failed.length === 0, published: done, failed };
				},
			},
		},
	});
}

export default createPlugin;
