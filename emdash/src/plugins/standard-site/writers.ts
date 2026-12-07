/**
 * Who wrote an update, as a DID, for the document's `contributors`.
 *
 * EmDash's plugin API gives a user's id, email and name, but not their DID,
 * and the first admin keeps a real email. Atmosphere Login records every
 * atproto sign-in in EmDash's `oauth_accounts` table (`provider = 'atproto'`,
 * `provider_account_id` = the DID), so read it there: one parameterized,
 * read-only query against the worker's `DB` binding.
 *
 * Users who signed in another way (a passkey invite) have no DID: no credit.
 */

/** The slice of a D1 binding used here (so tests can pass a fake). */
export interface D1Like {
	prepare(sql: string): { bind(...values: unknown[]): { first<T>(): Promise<T | null> } };
}

const DID = /^did:(plc:[a-z2-7]{24}|web:[a-zA-Z0-9.:%-]+)$/;

export function writerResolver(db: D1Like | undefined) {
	if (!db) return async () => null;
	return async (userId: string): Promise<string | null> => {
		const row = await db
			.prepare("SELECT provider_account_id AS did FROM oauth_accounts WHERE provider = 'atproto' AND user_id = ? LIMIT 1")
			.bind(userId)
			.first<{ did: unknown }>();
		return typeof row?.did === "string" && DID.test(row.did) ? row.did : null;
	};
}
