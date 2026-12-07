/**
 * Creates the future-retreats sign-up form (`emdash/seed/future-retreats-form.json`)
 * in the EmDash site's forms plugin, so `/future-retreats` has a form to show.
 *
 * Needs an API token with the `admin` scope (Admin → API tokens): creating a
 * form is a `plugins:manage` route. Notification addresses aren't in the
 * definition (the repo is public): add them in Admin → Forms afterwards.
 *
 *   node scripts/emdash/future-retreats-form.ts --site https://<site> --token-file <path> [--dry-run]
 *
 * Re-running is safe: an existing form with the same slug is left as it is, so
 * edits made in the admin survive.
 */

import { readFileSync } from 'node:fs';

export const FORM_FILE = new URL('../../emdash/seed/future-retreats-form.json', import.meta.url);

export interface FormDefinitionFile {
	name: string;
	slug: string;
	pages: unknown[];
	settings: Record<string, unknown>;
}

type Fetch = typeof fetch;

export interface FormsApi {
	slugs(): Promise<Set<string>>;
	create(form: FormDefinitionFile): Promise<string>;
}

const BASE = '/_emdash/api/plugins/emdash-forms/';

export function formsApi(site: string, token: string, fetchImpl: Fetch = fetch): FormsApi {
	const headers = { authorization: `Bearer ${token}`, 'x-emdash-request': '1', 'content-type': 'application/json' };
	async function call(route: string, body: unknown): Promise<unknown> {
		const res = await fetchImpl(new URL(`${BASE}${route}`, site), { method: 'POST', headers, body: JSON.stringify(body) });
		const text = await res.text();
		if (!res.ok) throw new Error(`POST ${route} → ${res.status}: ${text.slice(0, 300)}`);
		return text ? JSON.parse(text) : null;
	}
	return {
		async slugs() {
			const body = (await call('forms/list', {})) as { data?: { items?: Array<{ slug?: unknown }>; hasMore?: boolean } };
			const items = body.data?.items;
			if (!Array.isArray(items)) throw new Error('forms/list returned no items.');
			// The route returns the newest 100; more than that isn't this site.
			if (body.data?.hasMore) throw new Error('More than 100 forms: check by hand in Admin → Forms.');
			return new Set(items.flatMap((item) => (typeof item.slug === 'string' ? [item.slug] : [])));
		},
		async create(form) {
			const body = (await call('forms/create', form)) as { data?: { id?: unknown } };
			const id = body.data?.id;
			if (typeof id !== 'string') throw new Error('forms/create returned no id.');
			return id;
		}
	};
}

/** Creates the form unless one with its slug exists. Returns what happened, for the log. */
export async function ensureForm(form: FormDefinitionFile, api: FormsApi): Promise<string> {
	if ((await api.slugs()).has(form.slug)) return `skip  "${form.slug}" (already exists; edit it in Admin → Forms)`;
	const id = await api.create(form);
	return `added "${form.slug}" (${id})`;
}

export function readFormFile(file: URL = FORM_FILE): FormDefinitionFile {
	const form = JSON.parse(readFileSync(file, 'utf8')) as FormDefinitionFile;
	if (typeof form.slug !== 'string' || !Array.isArray(form.pages) || typeof form.settings !== 'object') {
		throw new Error(`${file.pathname} isn't a form definition.`);
	}
	return form;
}

function arg(argv: string[], name: string): string | undefined {
	const i = argv.indexOf(name);
	return i >= 0 ? argv[i + 1] : undefined;
}

async function main(argv: string[]): Promise<void> {
	const site = arg(argv, '--site');
	const tokenFile = arg(argv, '--token-file');
	const dryRun = argv.includes('--dry-run');
	if (!site || (!tokenFile && !dryRun)) {
		console.error('Usage: node scripts/emdash/future-retreats-form.ts --site <origin> --token-file <path> [--dry-run]');
		process.exit(2);
	}
	const form = readFormFile();
	if (dryRun) {
		console.log(`would add "${form.slug}" to ${site} unless it exists`);
		return;
	}
	const token = readFileSync(tokenFile!, 'utf8').trim();
	console.log(await ensureForm(form, formsApi(site, token)));
}

if (import.meta.main) {
	main(process.argv.slice(2)).catch((error: unknown) => {
		console.error(error instanceof Error ? error.message : error);
		process.exit(1);
	});
}
