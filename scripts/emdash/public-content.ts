/**
 * Cutover step: recreate the live site's PUBLIC sections and updates as
 * EmDash content. The gathering plugin's import skips them (public content
 * is EmDash's), so without this the new home would have no public story.
 *
 * Input is the export written by `export.ts` (only its `sections` are read,
 * and public rows hold no PII). Each entry is created, then published, via
 * EmDash's content API with an API token (Admin → API tokens). The cutover
 * uses one token with the `admin` scope: the plugin's admin routes need it,
 * and it covers content writes and setting `publishedAt`.
 *
 *   node scripts/emdash/public-content.ts --site https://<site> --token-file <path> --in /tmp/gathering-import.json [--dry-run]
 *
 * Re-running is safe: a published entry with the same title is skipped, and a
 * draft with the same title (a create whose publish failed) is published.
 */

import { readFileSync } from 'node:fs';

import type { ExportSection } from './export.ts';

export interface PlannedEntry {
	collection: 'retreat_sections' | 'updates';
	/** Where it came from, for the log (the live row id). */
	sourceId: number;
	data: { title: string; body: string; order?: number };
	/** Updates keep their live publish day (noon UTC, so the Pacific day is the same). */
	publishedAt?: string;
}

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

/** The EmDash entries for the live site's public rows. Invited and hidden rows belong to the plugin. */
export function planPublicContent(sections: ExportSection[]): PlannedEntry[] {
	return sections
		.filter((s) => s.visibility === 'public')
		.sort((a, b) => a.position - b.position || a.id - b.id)
		.map((s): PlannedEntry => {
			if (s.kind === 'update') {
				return {
					collection: 'updates',
					sourceId: s.id,
					data: { title: s.title, body: s.body },
					...(s.published_at && DAY_RE.test(s.published_at) ? { publishedAt: `${s.published_at}T12:00:00.000Z` } : {})
				};
			}
			return { collection: 'retreat_sections', sourceId: s.id, data: { title: s.title, body: s.body, order: s.position } };
		});
}

type Fetch = typeof fetch;

export interface Existing {
	id: string;
	status: string;
}

interface Api {
	/** Entries already in the collection, by title. */
	existing(collection: string): Promise<Map<string, Existing>>;
	create(entry: PlannedEntry): Promise<string>;
	publish(collection: string, id: string): Promise<void>;
}

export function emdashApi(site: string, token: string, fetchImpl: Fetch = fetch): Api {
	const headers = { authorization: `Bearer ${token}`, 'x-emdash-request': '1', 'content-type': 'application/json' };
	async function call(path: string, init: RequestInit = {}): Promise<unknown> {
		const res = await fetchImpl(new URL(path, site), { ...init, headers });
		const text = await res.text();
		if (!res.ok) throw new Error(`${init.method ?? 'GET'} ${path} → ${res.status}: ${text.slice(0, 300)}`);
		return text ? JSON.parse(text) : null;
	}
	return {
		async existing(collection) {
			const out = new Map<string, Existing>();
			let cursor: string | undefined;
			do {
				const q = new URLSearchParams({ limit: '100', ...(cursor ? { cursor } : {}) });
				const body = (await call(`/_emdash/api/content/${collection}?${q}`)) as {
					data?: { items?: Array<{ id?: unknown; status?: unknown; data?: { title?: unknown } }>; nextCursor?: string | null };
				};
				for (const item of body.data?.items ?? []) {
					if (typeof item.data?.title !== 'string' || typeof item.id !== 'string') continue;
					out.set(item.data.title, { id: item.id, status: typeof item.status === 'string' ? item.status : 'unknown' });
				}
				cursor = body.data?.nextCursor ?? undefined;
			} while (cursor);
			return out;
		},
		async create(entry) {
			const body = (await call(`/_emdash/api/content/${entry.collection}`, {
				method: 'POST',
				body: JSON.stringify({ data: entry.data, ...(entry.publishedAt ? { publishedAt: entry.publishedAt } : {}) })
			})) as { data?: { item?: { id?: unknown }; id?: unknown } };
			const id = body.data?.item?.id ?? body.data?.id;
			if (typeof id !== 'string') throw new Error(`Create in ${entry.collection} returned no id.`);
			return id;
		},
		async publish(collection, id) {
			await call(`/_emdash/api/content/${collection}/${encodeURIComponent(id)}/publish`, { method: 'POST', body: '{}' });
		}
	};
}

/** Re-runs match by title, so two live rows with one title in a collection can't both land. */
export function assertUniqueTitles(plan: PlannedEntry[]): void {
	const seen = new Map<string, number>();
	for (const entry of plan) {
		const key = `${entry.collection}\u0000${entry.data.title}`;
		const first = seen.get(key);
		if (first !== undefined) {
			throw new Error(
				`live #${first} and #${entry.sourceId} are both "${entry.data.title}" in ${entry.collection}: rename one on the live site and re-export.`
			);
		}
		seen.set(key, entry.sourceId);
	}
}

/**
 * Create and publish each planned entry. A published entry with the same title
 * is skipped; a draft with the same title is published (a create whose publish
 * failed on an earlier run).
 */
export async function applyPublicContent(
	plan: PlannedEntry[],
	api: Api,
	log: (line: string) => void = console.log
): Promise<{ created: number; published: number; skipped: number }> {
	assertUniqueTitles(plan);
	const byCollection = new Map<string, Map<string, Existing>>();
	let created = 0;
	let published = 0;
	let skipped = 0;
	for (const entry of plan) {
		if (!byCollection.has(entry.collection)) byCollection.set(entry.collection, await api.existing(entry.collection));
		const entries = byCollection.get(entry.collection)!;
		const found = entries.get(entry.data.title);
		if (found?.status === 'published') {
			log(`skip  ${entry.collection} "${entry.data.title}" (already published)`);
			skipped++;
			continue;
		}
		if (found) {
			await api.publish(entry.collection, found.id);
			entries.set(entry.data.title, { id: found.id, status: 'published' });
			log(`published ${entry.collection} "${entry.data.title}" (was ${found.status}, ${found.id})`);
			published++;
			continue;
		}
		const id = await api.create(entry);
		await api.publish(entry.collection, id);
		entries.set(entry.data.title, { id, status: 'published' });
		log(`added ${entry.collection} "${entry.data.title}" (live #${entry.sourceId} → ${id})`);
		created++;
	}
	return { created, published, skipped };
}

function arg(argv: string[], name: string): string | undefined {
	const i = argv.indexOf(name);
	return i >= 0 ? argv[i + 1] : undefined;
}

async function main(argv: string[]): Promise<void> {
	const site = arg(argv, '--site');
	const input = arg(argv, '--in');
	const tokenFile = arg(argv, '--token-file');
	const dryRun = argv.includes('--dry-run');
	if (!site || !input || (!tokenFile && !dryRun)) {
		console.error('Usage: node scripts/emdash/public-content.ts --site <origin> --token-file <path> --in <export.json> [--dry-run]');
		process.exit(2);
	}
	const exported = JSON.parse(readFileSync(input, 'utf8')) as { sections?: ExportSection[] };
	const plan = planPublicContent(exported.sections ?? []);
	assertUniqueTitles(plan);
	if (dryRun) {
		for (const e of plan) console.log(`would add ${e.collection} "${e.data.title}" (live #${e.sourceId})`);
		return;
	}
	const token = readFileSync(tokenFile!, 'utf8').trim();
	const { created, published, skipped } = await applyPublicContent(plan, emdashApi(site, token));
	console.log(`Done: ${created} added, ${published} drafts published, ${skipped} already published.`);
}

if (import.meta.main) {
	main(process.argv.slice(2)).catch((error: unknown) => {
		console.error(error instanceof Error ? error.message : error);
		process.exit(1);
	});
}
