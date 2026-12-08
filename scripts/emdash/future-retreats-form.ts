/**
 * Creates the future-retreats sign-up form (`emdash/seed/future-retreats-form.json`)
 * in the EmDash site's forms plugin, so `/future-retreats` has a form to show.
 *
 * Needs an API token with the `admin` scope (Admin → API tokens): creating a
 * form is a `plugins:manage` route.
 *
 *   node scripts/emdash/future-retreats-form.ts --site https://<site> --token-file <path> [--dry-run]
 *     [--notify <email>[,<email>…] | --notify none]
 *
 * Re-running is safe: an existing form with the same slug is left as it is, so
 * edits made in the admin survive.
 *
 * `--notify` sets who gets an email per submission (the plugin's
 * `notifyEmails`; `none` clears it). The admin's form editor has no field for
 * it, and the addresses stay out of the definition file because the repo is
 * public. Only that setting changes; the plugin merges it into the rest.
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
	/** The id of the form with this slug, or null. */
	idOf(slug: string): Promise<string | null>;
	setNotifyEmails(id: string, emails: string[]): Promise<void>;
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
	async function list(): Promise<Array<{ id?: unknown; slug?: unknown }>> {
		const body = (await call('forms/list', {})) as { data?: { items?: Array<{ id?: unknown; slug?: unknown }>; hasMore?: boolean } };
		const items = body.data?.items;
		if (!Array.isArray(items)) throw new Error('forms/list returned no items.');
		// The route returns the newest 100; more than that isn't this site.
		if (body.data?.hasMore) throw new Error('More than 100 forms: check by hand in Admin → Forms.');
		return items;
	}
	return {
		async slugs() {
			return new Set((await list()).flatMap((item) => (typeof item.slug === 'string' ? [item.slug] : [])));
		},
		async idOf(slug) {
			const id = (await list()).find((item) => item.slug === slug)?.id;
			return typeof id === 'string' ? id : null;
		},
		async setNotifyEmails(id, emails) {
			await call('forms/update', { id, settings: { notifyEmails: emails } });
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

const EMAIL = /^[^\s@,]+@[^\s@,]+\.[^\s@,]+$/;

/** `--notify`'s value: comma-separated addresses, or `none` for no one. */
export function parseNotify(value: string): string[] {
	if (value.trim() === 'none') return [];
	const emails = value.split(',').map((e) => e.trim()).filter(Boolean);
	const bad = emails.filter((e) => !EMAIL.test(e));
	if (emails.length === 0 || bad.length) throw new Error(`--notify needs email addresses (or "none"); not an address: ${bad.join(', ') || '(empty)'}`);
	return [...new Set(emails)];
}

/** Points the form's per-submission emails at `emails`. Returns what happened, for the log. */
export async function setNotify(slug: string, emails: string[], api: FormsApi): Promise<string> {
	const id = await api.idOf(slug);
	if (!id) throw new Error(`No form "${slug}" on the site: run without --notify first to create it.`);
	await api.setNotifyEmails(id, emails);
	return emails.length ? `notify "${slug}" → ${emails.length} address${emails.length === 1 ? '' : 'es'}` : `notify "${slug}" → no one`;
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
	const notifyArg = arg(argv, '--notify');
	if (!site || (!tokenFile && !dryRun) || (argv.includes('--notify') && notifyArg === undefined)) {
		console.error('Usage: node scripts/emdash/future-retreats-form.ts --site <origin> --token-file <path> [--dry-run] [--notify <email>[,<email>…] | --notify none]');
		process.exit(2);
	}
	const notify = notifyArg === undefined ? undefined : parseNotify(notifyArg);
	const form = readFormFile();
	if (dryRun) {
		console.log(`would add "${form.slug}" to ${site} unless it exists`);
		if (notify) console.log(`would send its submissions to ${notify.length} address${notify.length === 1 ? '' : 'es'}`);
		return;
	}
	const token = readFileSync(tokenFile!, 'utf8').trim();
	const api = formsApi(site, token);
	console.log(await ensureForm(form, api));
	if (notify) console.log(await setNotify(form.slug, notify, api));
}

if (import.meta.main) {
	main(process.argv.slice(2)).catch((error: unknown) => {
		console.error(error instanceof Error ? error.message : error);
		process.exit(1);
	});
}
