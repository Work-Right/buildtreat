/**
 * Keeps the publisher's repo in step with the site's public updates.
 *
 * - Publish or edit a live update → put the publication (when it changed)
 *   and the update's document. A first publish also queues its cross-post.
 * - Cross-post: only once the AppView verifies the page against the document
 *   (`verifiedRefs`); then the post goes out with those refs and the document
 *   gets its `bskyPostRef`. Until then it waits for the retry cron (every
 *   minute, for up to a day), never posting an unverified card.
 * - Unpublish or delete → delete the document and the cross-post.
 *
 * Per-entry state lives in plugin KV under `entry:<id>`.
 */
import { type Account, type Fetcher, PdsClient, type SessionStore, verifiedRefs } from "./atproto";
import {
	buildDocument,
	buildPost,
	buildPublication,
	DOCUMENT_NSID,
	documentUri,
	entryRkey,
	firstImagePath,
	isBlueskyPost,
	POST_NSID,
	PUBLICATION_NSID,
	publicationRkey,
	publicationUri,
	type Blob,
	type StrongRef,
	updatePath,
} from "./records";
import type { Body } from "../../lib/body";

export interface SiteConfig {
	siteUrl: string;
	name: string;
	description: string;
	/** The publisher account (the site's own Bluesky account). */
	did: string;
	pds: string;
	collection: string;
	/** Fallback cover and card thumbnail, a path on the site (under 1 MB). */
	defaultCover: string;
}

export interface SyncContext {
	http: Fetcher;
	kv: SessionStore & { list(prefix?: string): Promise<Array<{ key: string; value: unknown }>> };
	log: { info(m: string, d?: unknown): void; warn(m: string, d?: unknown): void; error(m: string, d?: unknown): void };
	appPassword: string;
	now?: () => Date;
	/**
	 * The DID of an entry's writer, to credit them in `contributors`.
	 * Bluesky's card ignores it (its byline is the repo owner, the site
	 * account); other standard.site readers may show it.
	 */
	writerDid?: (entryId: string) => Promise<string | null>;
}

export type PostState = "pending" | "posted" | "skipped" | "failed";

export interface EntryState {
	postState: PostState;
	/** When the cross-post was queued (pending) or settled. */
	since: string;
	postRef?: StrongRef;
	reason?: string;
}

/** An update as the hooks see it (fields may sit on the item or under `data`). */
export interface Entry {
	/** The EmDash ULID: the records' key. */
	id: string;
	/** The page's address segment: the slug, or the ULID when there is none (as EmDash's loader does). */
	slug: string;
	title: string;
	body: Body;
	publishedAt: string;
	updatedAt?: string;
}

/** How long a cross-post waits for the AppView before giving up. */
export const CROSSPOST_WINDOW_MS = 24 * 60 * 60 * 1000;
const MAX_IMAGE = 1_000_000;
const PUBLICATION_KEY = "state:publication";
const stateKey = (id: string) => `entry:${id}`;

export function toEntry(content: Record<string, unknown>): Entry | null {
	const data = (content.data && typeof content.data === "object" ? content.data : {}) as Record<string, unknown>;
	const pick = (k: string) => content[k] ?? data[k];
	const id = pick("id");
	const title = pick("title");
	const publishedAt = pick("publishedAt") ?? pick("published_at");
	if (typeof id !== "string" || typeof title !== "string") return null;
	const updatedAt = pick("updatedAt") ?? pick("updated_at");
	const slug = pick("slug");
	return {
		id,
		slug: typeof slug === "string" && slug ? slug : id,
		title,
		body: pick("body") as Body,
		publishedAt: typeof publishedAt === "string" ? publishedAt : new Date().toISOString(),
		...(typeof updatedAt === "string" ? { updatedAt } : {}),
	};
}

export class Syncer {
	readonly client: PdsClient;
	private readonly now: () => Date;

	constructor(
		private readonly ctx: SyncContext,
		private readonly cfg: SiteConfig,
	) {
		const account: Account = { pds: cfg.pds, did: cfg.did, appPassword: ctx.appPassword };
		this.client = new PdsClient(ctx.http, ctx.kv, account);
		this.now = ctx.now ?? (() => new Date());
	}

	pageUrl(entry: Entry): string {
		return `${this.cfg.siteUrl}${updatePath(entry.slug)}`;
	}

	/** The publication, re-put only when its record changed. The icon is the account's avatar blob. */
	async ensurePublication(): Promise<void> {
		const profile = await this.client.getRecord<{ avatar?: Blob }>("app.bsky.actor.profile", "self");
		const record = buildPublication({
			siteUrl: this.cfg.siteUrl,
			name: this.cfg.name,
			description: this.cfg.description,
			...(profile?.value.avatar ? { icon: profile.value.avatar } : {}),
		});
		const json = JSON.stringify(record);
		if ((await this.ctx.kv.get<string>(PUBLICATION_KEY)) === json) return;
		await this.client.putRecord(PUBLICATION_NSID, publicationRkey(), record);
		await this.ctx.kv.set(PUBLICATION_KEY, json);
	}

	/** An image on the site as a blob in the publisher's repo, cached by path. */
	private async imageBlob(path: string): Promise<Blob | null> {
		const key = `blob:${path}`;
		const cached = await this.ctx.kv.get<Blob>(key);
		if (cached) return cached;
		const res = await this.ctx.http.fetch(`${this.cfg.siteUrl}${path}`);
		if (!res.ok) return null;
		const type = (res.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
		const bytes = await res.arrayBuffer();
		if (!type.startsWith("image/") || bytes.byteLength > MAX_IMAGE) return null;
		const blob = await this.client.uploadBlob(bytes, type);
		await this.ctx.kv.set(key, blob);
		return blob;
	}

	/** The update's first image, else the site's cover. Never fails the sync. */
	async cover(body: Body): Promise<Blob | undefined> {
		for (const path of [firstImagePath(body), this.cfg.defaultCover]) {
			if (!path) continue;
			try {
				const blob = await this.imageBlob(path);
				if (blob) return blob;
			} catch (e) {
				this.ctx.log.warn("standard-site: cover image skipped", { path, error: String(e) });
			}
		}
		return undefined;
	}

	async state(entryId: string): Promise<EntryState | null> {
		return this.ctx.kv.get<EntryState>(stateKey(entryId));
	}

	private async setState(entryId: string, s: EntryState): Promise<void> {
		await this.ctx.kv.set(stateKey(entryId), s);
	}

	private async putDocument(entry: Entry, cover: Blob | undefined, postRef?: StrongRef): Promise<StrongRef> {
		const writer = await this.writer(entry);
		return this.client.putRecord(
			DOCUMENT_NSID,
			entryRkey(entry.id),
			buildDocument({
				did: this.cfg.did,
				path: updatePath(entry.slug),
				title: entry.title,
				body: entry.body,
				publishedAt: entry.publishedAt,
				updatedAt: entry.updatedAt,
				coverImage: cover,
				bskyPostRef: postRef,
				...(writer ? { contributors: [{ did: writer, role: "author" }] } : {}),
			}),
		);
	}

	/** The writer's DID, or nothing: a failed lookup never blocks publishing. */
	private async writer(entry: Entry): Promise<string | null> {
		if (!this.ctx.writerDid) return null;
		try {
			return await this.ctx.writerDid(entry.id);
		} catch (e) {
			this.ctx.log.warn("standard-site: writer lookup failed", { id: entry.id, error: e instanceof Error ? e.message : String(e) });
			return null;
		}
	}

	/**
	 * Publish (or refresh) an update's document. `crosspost: false` (the
	 * backfill) publishes the document without ever cross-posting it.
	 */
	async publish(entry: Entry, opts: { crosspost: boolean }): Promise<EntryState> {
		// State first: if a PDS call below fails, a pending entry is retried by
		// the cron (`retry`) and others by their next edit.
		let s = await this.state(entry.id);
		if (!s) {
			const at = this.now().toISOString();
			s = !opts.crosspost
				? { postState: "skipped", since: at, reason: "backfill" }
				: isBlueskyPost(entry.body)
					? { postState: "skipped", since: at, reason: "bluesky-post" }
					: { postState: "pending", since: at };
			await this.setState(entry.id, s);
		}
		await this.ensurePublication();
		const cover = await this.cover(entry.body);
		if (!(await this.putLiveDocument(entry, cover, s.postRef))) return s;
		// Backfill (crosspost: false) never posts; a pending entry waits for the cron.
		if (opts.crosspost && s.postState === "pending") s = await this.tryCrosspost(entry, s, cover);
		return s;
	}

	/**
	 * An edit to a live update: re-put its document, keeping any cross-post
	 * ref. Only for entries this plugin already published; it never creates
	 * state, so it can't race `afterPublish` (which EmDash runs deferred)
	 * into skipping the first cross-post. Updates live before the plugin
	 * get their documents from the backfill.
	 */
	async refresh(entry: Entry): Promise<EntryState | null> {
		if (!(await this.state(entry.id))) return null;
		const cover = await this.cover(entry.body);
		// Re-read after the cover fetch: a cross-post may have landed meanwhile,
		// and its bskyPostRef must survive this write.
		const s = await this.state(entry.id);
		if (!s) return null;
		return (await this.putLiveDocument(entry, cover, s.postRef)) ? s : null;
	}

	/**
	 * Put the document, then confirm the entry is still live. Nothing locks
	 * an entry against an unpublish between our reads and writes, so if
	 * `withdraw` ran meanwhile (its state is gone), take the records back
	 * and report false. Same check as `tryCrosspost`'s.
	 */
	private async putLiveDocument(entry: Entry, cover: Blob | undefined, postRef?: StrongRef): Promise<boolean> {
		await this.putDocument(entry, cover, postRef);
		if (await this.state(entry.id)) return true;
		await this.removeRecords(entry.id);
		return false;
	}

	/**
	 * The cron's retry of a pending entry: `publish` again (re-putting a
	 * document whose first write failed), but never for an entry that has no
	 * state any more: an unpublish withdrew it after the cron read it.
	 */
	async retry(entry: Entry): Promise<EntryState | null> {
		if (!(await this.state(entry.id))) return null;
		return this.publish(entry, { crosspost: true });
	}

	/** One attempt: post if the AppView verifies the page now; else stay pending (or fail past the window). */
	async tryCrosspost(entry: Entry, s: EntryState, cover?: Blob): Promise<EntryState> {
		if (s.postState !== "pending") return s;
		const url = this.pageUrl(entry);
		const refs = await verifiedRefs(this.ctx.http, url, documentUri(this.cfg.did, entry.id));
		if (!refs) {
			if (this.now().getTime() - Date.parse(s.since) <= CROSSPOST_WINDOW_MS) return s;
			const failed: EntryState = { postState: "failed", since: this.now().toISOString(), reason: "not verified within a day" };
			await this.setState(entry.id, failed);
			this.ctx.log.error("standard-site: cross-post gave up (the AppView never verified the page)", { id: entry.id, url });
			return failed;
		}
		// Verification takes a network round trip: an unpublish may have
		// withdrawn the entry meanwhile.
		const current = await this.state(entry.id);
		if (current?.postState !== "pending") return current ?? s;
		const thumb = cover ?? (await this.cover(entry.body));
		const postRef = await this.client.putRecord(
			POST_NSID,
			entryRkey(entry.id),
			buildPost({ url, title: entry.title, body: entry.body, createdAt: this.now().toISOString(), thumb, associatedRefs: refs }),
		);
		await this.putDocument(entry, thumb, postRef);
		// Withdrawn while posting: take back what this attempt wrote.
		if ((await this.state(entry.id))?.postState !== "pending") {
			await this.removeRecords(entry.id);
			return s;
		}
		const posted: EntryState = { postState: "posted", since: this.now().toISOString(), postRef };
		await this.setState(entry.id, posted);
		this.ctx.log.info("standard-site: cross-posted", { id: entry.id, post: postRef.uri });
		return posted;
	}

	/**
	 * Remove an update's document and cross-post (unpublish or delete). The
	 * post is deleted even with no recorded ref, in case a cross-post was
	 * mid-flight; deleting a missing record is a no-op on the PDS.
	 */
	async withdraw(entryId: string): Promise<void> {
		await this.ctx.kv.delete(stateKey(entryId));
		await this.removeRecords(entryId);
	}

	private async removeRecords(entryId: string): Promise<void> {
		const rkey = entryRkey(entryId);
		await this.client.deleteRecord(DOCUMENT_NSID, rkey);
		await this.client.deleteRecord(POST_NSID, rkey);
	}

	/** Entries still waiting to cross-post. */
	async pending(): Promise<string[]> {
		const rows = await this.ctx.kv.list("entry:");
		return rows.filter((r) => (r.value as EntryState | null)?.postState === "pending").map((r) => r.key.slice("entry:".length));
	}

	publicationUri(): string {
		return publicationUri(this.cfg.did);
	}
}
