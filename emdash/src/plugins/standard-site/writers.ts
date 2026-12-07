/**
 * Who wrote an update, as a DID, for the document's `contributors`.
 *
 * The plugin API has neither DIDs nor an entry's author (`ContentItem` has no
 * `authorId`), and the first admin keeps a real email. So read both from
 * EmDash's tables in one parameterized, read-only query on the worker's `DB`
 * binding: the entry's system `author_id` column (never an editable field),
 * joined to the DID Atmosphere Login recorded in `oauth_accounts`.
 *
 * Writers without an atproto sign-in (a passkey invite) get no credit.
 */

/** The slice of a D1 binding used here (so tests can pass a fake). */
export interface D1Like {
	prepare(sql: string): { bind(...values: unknown[]): { first<T>(): Promise<T | null> } };
}

const DID = /^did:(plc:[a-z2-7]{24}|web:[a-zA-Z0-9.:%-]+)$/;
const COLLECTION = /^[a-z][a-z0-9_]*$/;

export function writerResolver(db: D1Like | undefined, collection: string) {
	// EmDash names a collection's table `ec_<slug>`; slugs are this shape, but
	// a table name can't be a bound parameter, so check before interpolating.
	if (!db || !COLLECTION.test(collection)) return async () => null;
	const sql =
		`SELECT o.provider_account_id AS did FROM "ec_${collection}" AS c ` +
		`JOIN oauth_accounts AS o ON o.user_id = c.author_id AND o.provider = 'atproto' ` +
		`WHERE c.id = ? LIMIT 1`;
	return async (entryId: string): Promise<string | null> => {
		const row = await db.prepare(sql).bind(entryId).first<{ did: unknown }>();
		return typeof row?.did === "string" && DID.test(row.did) ? row.did : null;
	};
}
