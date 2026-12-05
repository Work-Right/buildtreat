import { describe, expect, it } from 'vitest';
import { sqliteD1 } from '$lib/server/test/sqlite-d1';
import { createSection } from './sections';
import { loadUpdatePage } from './update-page';
import { documentUri, publicationUri } from './standard-site';

const DID = 'did:plc:h3wpawnrlptr4534chevddo6';
const ORIGIN = 'https://buildersretre.at/';
const ON = { STANDARD_SITE_DID: DID, STANDARD_SITE_APP_PASSWORD: 'x' };

async function seeded() {
	const db = sqliteD1();
	const pub = await createSection(db, { title: 'We’re here', body: 'The first of us **arrive** tonight.', visibility: 'public', kind: 'update', publishedAt: '2026-12-04' }, DID);
	const inv = await createSection(db, { title: 'Wifi', body: 'password **secret**', visibility: 'invited', kind: 'update', publishedAt: '2026-12-04' }, DID);
	const hidden = await createSection(db, { title: 'Draft', body: 'wip', visibility: 'hidden', kind: 'update', publishedAt: '2026-12-04' }, DID);
	const section = await createSection(db, { title: 'The retreat', body: 'x', visibility: 'public' }, DID);
	return { db, pub, inv, hidden, section };
}

describe('loadUpdatePage', () => {
	it('renders a public update with its canonical URL, preview and standard.site tags', async () => {
		const { db, pub } = await seeded();
		const page = await loadUpdatePage(db, pub, 'public', ORIGIN, ON);
		expect(page).toMatchObject({
			day: '2026-12-04',
			dayLabel: 'Dec 4, 2026',
			canonical: `https://buildersretre.at/updates/${pub}`,
			preview: { description: 'The first of us arrive tonight.' },
			standardSite: { document: documentUri(DID, pub), publication: publicationUri(DID) }
		});
		expect(page?.update.html).toContain('<strong>arrive</strong>');
	});

	it('omits the standard.site tags until publishing is configured', async () => {
		const { db, pub } = await seeded();
		expect((await loadUpdatePage(db, pub, 'public', ORIGIN, { STANDARD_SITE_DID: DID }))?.standardSite).toBeNull();
	});

	it('shows invited updates to invited viewers only, untagged and unadvertised', async () => {
		const { db, inv } = await seeded();
		expect(await loadUpdatePage(db, inv, 'public', ORIGIN, ON)).toBeNull();
		const page = await loadUpdatePage(db, inv, 'invited', ORIGIN, ON);
		expect(page?.standardSite).toBeNull();
		expect(page?.preview).toBeNull();
	});

	it('hides drafts from everyone but organizers', async () => {
		const { db, hidden } = await seeded();
		expect(await loadUpdatePage(db, hidden, 'invited', ORIGIN, ON)).toBeNull();
		expect(await loadUpdatePage(db, hidden, 'organizer', ORIGIN, ON)).not.toBeNull();
	});

	it('404s page sections and missing ids', async () => {
		const { db, section } = await seeded();
		expect(await loadUpdatePage(db, section, 'organizer', ORIGIN, ON)).toBeNull();
		expect(await loadUpdatePage(db, 9999, 'organizer', ORIGIN, ON)).toBeNull();
	});
});
