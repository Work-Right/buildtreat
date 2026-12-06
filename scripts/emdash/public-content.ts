/**
 * Cutover step: recreate the live site's PUBLIC sections and updates as
 * EmDash content. The gathering plugin's import skips them (public content
 * is EmDash's), so without this the new home would have no public story.
 *
 * Input is the export written by `export.ts` (only its `sections` are read,
 * and public rows hold no PII). Each entry is created, then published, via
 * EmDash's content API with an API token (Admin → API tokens, scope
 * `content:write`; an Admin token can also set `publishedAt`).
 *
 *   node scripts/emdash/public-content.ts --site https://<site> --token-file <path> --in /tmp/gathering-import.json [--dry-run]
 *
 * Re-running is safe: an entry whose title already exists in the collection
 * is skipped.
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

interface Api {
	titles(collection: string): Promise<Set<string>>;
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
		async titles(collection) {
			const out = new Set<string>();
			let cursor: string | undefined;
			do {
				const q = new URLSearchParams({ limit: '100', ...(cursor ? { cursor } : {}) });
				const body = (await call(`/_emdash/api/content/${collection}?${q}`)) as {
					data?: { items?: Array<{ data?: { title?: unknown } }>; nextCursor?: string | null };
				};
				for (const item of body.data?.items ?? []) if (typeof item.data?.title === 'string') out.add(item.data.title);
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

/** Create and publish each planned entry, skipping titles the collection already has. */
export async function applyPublicContent(
	plan: PlannedEntry[],
	api: Api,
	log: (line: string) => void = console.log
): Promise<{ created: number; skipped: number }> {
	const existing = new Map<string, Set<string>>();
	let created = 0;
	let skipped = 0;
	for (const entry of plan) {
		if (!existing.has(entry.collection)) existing.set(entry.collection, await api.titles(entry.collection));
		const titles = existing.get(entry.collection)!;
		if (titles.has(entry.data.title)) {
			log(`skip  ${entry.collection} "${entry.data.title}" (already there)`);
			skipped++;
			continue;
		}
		const id = await api.create(entry);
		await api.publish(entry.collection, id);
		titles.add(entry.data.title);
		log(`added ${entry.collection} "${entry.data.title}" (live #${entry.sourceId} → ${id})`);
		created++;
	}
	return { created, skipped };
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
	if (dryRun) {
		for (const e of plan) console.log(`would add ${e.collection} "${e.data.title}" (live #${e.sourceId})`);
		return;
	}
	const token = readFileSync(tokenFile!, 'utf8').trim();
	const { created, skipped } = await applyPublicContent(plan, emdashApi(site, token));
	console.log(`Done: ${created} added, ${skipped} already there.`);
}

if (import.meta.main) {
	main(process.argv.slice(2)).catch((error: unknown) => {
		console.error(error instanceof Error ? error.message : error);
		process.exit(1);
	});
}
