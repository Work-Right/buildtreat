import { describe, expect, it, vi } from 'vitest';

import { futureRetreats } from '../../src/lib/content';
import { ensureForm, formsApi, parseNotify, readFormFile, setNotify, type FormsApi } from './future-retreats-form';

describe('the future-retreats form definition', () => {
	const form = readFormFile();

	it('has the slug the page renders', () => {
		expect(form.slug).toBe(futureRetreats.formSlug);
	});

	it('asks for an email and consent, and commits no notification addresses', () => {
		const fields = (form.pages as Array<{ fields: Array<{ name: string; type: string; required: boolean }> }>).flatMap((p) => p.fields);
		expect(fields.find((f) => f.name === 'email')).toMatchObject({ type: 'email', required: true });
		expect(fields.find((f) => f.name === 'consent')).toMatchObject({ type: 'checkbox', required: true });
		expect(new Set(fields.map((f) => f.name)).size).toBe(fields.length);
		// The plugin submits a checkbox's defaultValue as its value but stores only on/true/1 as
		// checked: a custom value would record a ticked box as false.
		for (const f of fields.filter((f) => f.type === 'checkbox')) expect(f).not.toHaveProperty('defaultValue');
		expect(form.settings.notifyEmails).toEqual([]);
		expect(form.settings.autoresponder).toBeUndefined();
		expect(form.settings.spamProtection).toBe('honeypot');
	});
});

describe('ensureForm', () => {
	const form = readFormFile();
	const api = (slugs: string[]): FormsApi & { create: ReturnType<typeof vi.fn> } => ({
		slugs: async () => new Set(slugs),
		create: vi.fn(async () => 'f1'),
		idOf: async () => null,
		setNotifyEmails: async () => {}
	});

	it('creates the form when its slug is free', async () => {
		const a = api(['contact']);
		expect(await ensureForm(form, a)).toMatch(/^added "future-retreats" \(f1\)/);
		expect(a.create).toHaveBeenCalledWith(form);
	});

	it('leaves an existing form alone', async () => {
		const a = api(['future-retreats']);
		expect(await ensureForm(form, a)).toMatch(/^skip/);
		expect(a.create).not.toHaveBeenCalled();
	});
});

describe('formsApi', () => {
	it('posts to the forms plugin with the token and reads slugs and the new id', async () => {
		const calls: Array<{ url: string; init: RequestInit }> = [];
		const fetchImpl = (async (url: URL, init: RequestInit) => {
			calls.push({ url: String(url), init });
			const body = String(url).endsWith('forms/list')
				? { data: { items: [{ id: 'a', slug: 'contact' }], hasMore: false } }
				: { data: { id: 'f1' } };
			return new Response(JSON.stringify(body), { status: 200 });
		}) as unknown as typeof fetch;
		const a = formsApi('https://site.test', 'tok', fetchImpl);
		expect(await a.slugs()).toEqual(new Set(['contact']));
		expect(await a.create(readFormFile())).toBe('f1');
		expect(calls.map((c) => c.url)).toEqual([
			'https://site.test/_emdash/api/plugins/emdash-forms/forms/list',
			'https://site.test/_emdash/api/plugins/emdash-forms/forms/create'
		]);
		expect((calls[0]!.init.headers as Record<string, string>).authorization).toBe('Bearer tok');
	});

	it('throws on an error response', async () => {
		const fetchImpl = (async () => new Response('nope', { status: 403 })) as unknown as typeof fetch;
		await expect(formsApi('https://site.test', 'tok', fetchImpl).slugs()).rejects.toThrow(/403/);
	});
});

describe('--notify', () => {
	it('parses comma-separated addresses, dedupes, and takes "none" for no one', () => {
		expect(parseNotify('a@x.test, b@x.test,a@x.test')).toEqual(['a@x.test', 'b@x.test']);
		expect(parseNotify('none')).toEqual([]);
		expect(() => parseNotify('a@x.test,nope')).toThrow(/nope/);
		expect(() => parseNotify('')).toThrow(/email/);
	});

	it('sets only notifyEmails on the form with the slug', async () => {
		const calls: Array<{ url: string; body: unknown }> = [];
		const fetchImpl = (async (url: URL, init: RequestInit) => {
			calls.push({ url: String(url), body: JSON.parse(String(init.body)) });
			const body = String(url).endsWith('forms/list') ? { data: { items: [{ id: 'f9', slug: 'future-retreats' }], hasMore: false } } : { data: {} };
			return new Response(JSON.stringify(body), { status: 200 });
		}) as unknown as typeof fetch;
		const api = formsApi('https://site.test', 'tok', fetchImpl);
		expect(await setNotify('future-retreats', ['a@x.test'], api)).toBe('notify "future-retreats" → 1 address');
		expect(calls[1]).toEqual({
			url: 'https://site.test/_emdash/api/plugins/emdash-forms/forms/update',
			body: { id: 'f9', settings: { notifyEmails: ['a@x.test'] } }
		});
		await expect(setNotify('missing', [], api)).rejects.toThrow(/No form "missing"/);
	});
});
