import { describe, expect, it } from 'vitest';
import { actorKey, buildersToPlain, parseBuilders, renderBuilders, shortBio, type BuilderProfiles } from './builders';
import { builderActors, renderMarkdown } from './render';

const DID = 'did:plc:abcdefghijklmnopqrstuvwx';
const alice = {
	did: DID,
	handle: 'alice.example',
	displayName: 'Alice A',
	avatar: 'https://cdn.bsky.app/img/avatar/plain/x/y@jpeg',
	description: 'Building things on atproto.\nSecond line.'
};
const profiles: BuilderProfiles = { 'alice.example': alice };

describe('actorKey', () => {
	it('normalizes handles and keeps valid DIDs', () => {
		expect(actorKey('@Alice.Example')).toBe('alice.example');
		expect(actorKey(DID)).toBe(DID);
	});
	it('rejects junk', () => {
		expect(actorKey('@nodot')).toBeNull();
		expect(actorKey('@handle.invalid')).toBeNull();
		expect(actorKey('did:plc:short')).toBeNull();
	});
});

describe('parseBuilders', () => {
	it('reads actor, optional name and bio with any dash', () => {
		const lines = parseBuilders(
			`@alice.example — Bio one\n\n@bob.example (Bob Smith) -- Bio two\n@carol.example\n${DID} – Bio four\n@dan.example (Dan)`
		);
		expect(lines).toEqual([
			{ ok: true, entry: { actor: 'alice.example', name: null, bio: 'Bio one' } },
			{ ok: true, entry: { actor: 'bob.example', name: 'Bob Smith', bio: 'Bio two' } },
			{ ok: true, entry: { actor: 'carol.example', name: null, bio: null } },
			{ ok: true, entry: { actor: DID, name: null, bio: 'Bio four' } },
			{ ok: true, entry: { actor: 'dan.example', name: 'Dan', bio: null } }
		]);
	});
	it('reports lines that are not builders', () => {
		expect(parseBuilders('Just some text\n@ok.example')[0]).toEqual({ ok: false, line: 1, text: 'Just some text' });
	});
});

describe('shortBio', () => {
	it('flattens whitespace and cuts at a word', () => {
		expect(shortBio('a\n\nb')).toBe('a b');
		const long = 'word '.repeat(100);
		const cut = shortBio(long, 50)!;
		expect(cut.endsWith('…')).toBe(true);
		expect([...cut].length).toBeLessThanOrEqual(51);
		expect(shortBio('  ')).toBeNull();
	});
});

describe('renderBuilders', () => {
	it('uses the profile: avatar, display name, verified handle link, Bluesky bio fallback', () => {
		const html = renderBuilders('@alice.example', { profiles });
		expect(html).toContain('<img src="https://cdn.bsky.app/img/avatar/plain/x/y@jpeg" alt=""');
		expect(html).toContain('<span class="builder-name">Alice A</span>');
		expect(html).toContain('href="https://bsky.app/profile/alice.example"');
		expect(html).toContain('Building things on atproto. Second line.');
	});
	it('lets the organizer override name and bio', () => {
		const html = renderBuilders('@alice.example (Alice Override) — Written bio', { profiles });
		expect(html).toContain('Alice Override');
		expect(html).not.toContain('Alice A<');
		expect(html).toContain('Written bio');
		expect(html).not.toContain('Building things');
	});
	it('unresolved: typed handle unlinked, initials, no bio unless written', () => {
		const html = renderBuilders('@bob.example');
		expect(html).toContain('<span class="builder-name builder-name-handle">@bob.example</span>');
		expect(html).not.toContain('href=');
		expect(html).not.toContain('builder-bio');
	});
	it('escapes everything the organizer and the profile wrote', () => {
		const evil: BuilderProfiles = {
			'alice.example': { ...alice, displayName: '<b>x</b>', description: '"><script>alert(1)</script>' }
		};
		const html = renderBuilders('@alice.example\n@bob.example (<img src=x>) — <script>', { profiles: evil });
		expect(html).not.toContain('<script>');
		expect(html).not.toContain('<b>');
		expect(html).not.toContain('<img src=x>');
		expect(html).toContain('&lt;script&gt;');
	});
	it('drops non-CDN avatars', () => {
		const html = renderBuilders('@alice.example', { profiles: { 'alice.example': { ...alice, avatar: 'https://evil.example/a.png' } } });
		expect(html).not.toContain('<img');
	});
	it('shows bad lines and the bio placeholder only in preview', () => {
		expect(renderBuilders('oops')).toBe('');
		const preview = renderBuilders('oops\n@bob.example', { preview: true });
		expect(preview).toContain('Line 1 isn’t a builder');
		expect(preview).toContain('builder-placeholder');
	});
});

describe('renderMarkdown with builders', () => {
	const src = 'Meet them:\n\n```builders\n@alice.example\n@bob.example — Bob bio\n```\n\n```\ncode stays code\n```';
	it('renders the block as cards and leaves other fences alone', () => {
		const html = renderMarkdown(src, { profiles });
		expect(html).toContain('<ul class="builders" role="list">');
		expect(html).toContain('Alice A');
		expect(html).toContain('<pre><code>code stays code');
	});
	it('collects the actors to look up', () => {
		expect(builderActors(src)).toEqual(['alice.example', 'bob.example']);
	});
});

describe('buildersToPlain', () => {
	it('turns blocks into one line per person', () => {
		expect(buildersToPlain('Hi\n\n```builders\n@alice.example (Alice) — Bio\n@bob.example\n```\n\nBye')).toBe(
			'Hi\n\nAlice (@alice.example) — Bio\n@bob.example\n\nBye'
		);
	});
});
