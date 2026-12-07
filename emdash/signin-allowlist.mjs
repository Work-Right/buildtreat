/**
 * Who may use "Sign in with Atmosphere" (EmDash's atproto login) on the admin.
 *
 * - Organizers: `ORGANIZER_DIDS` (comma-separated env). Bryan's DID. Existing
 *   Admins keep their role.
 * - Contributors: DIDs from `CONTRIBUTOR_DIDS` (comma-separated env), else the
 *   file at `CONTRIBUTOR_DIDS_FILE` (default
 *   `~/.config/buildtreat/contributor-dids.txt`): one DID per line, `#`
 *   comments allowed (`did:plc:… # handle`). New accounts arrive as
 *   Contributor (`defaultRole: 20`). Never committed: the repo is public and
 *   the list says who's attending.
 *
 * EmDash fixes this list at build time, so adding or removing someone is a
 * redeploy. A deploy refuses to build without a contributor source, or with a
 * file that lists no DIDs (an empty `CONTRIBUTOR_DIDS=` is the explicit
 * "none"), so a missing or emptied file can't silently lock contributors out.
 *
 * On a fresh database the first allowed sign-in becomes Admin, so cutover
 * sessions (`EMDASH_CUTOVER=1`) admit organizers only.
 */
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

export const CONTRIBUTOR_ROLE = 20;

const DID_RE = /^did:(?:plc:[a-z2-7]{24}|web:[a-z0-9](?:[a-z0-9.-]{0,251}[a-z0-9])?)$/;

/** Comma-separated list → trimmed, non-empty entries. */
export function splitList(value) {
	return (value ?? "")
		.split(",")
		.map((s) => s.trim())
		.filter(Boolean);
}

/** A contributor file's DIDs: one per line, `#` starts a comment. */
export function parseDidFile(text) {
	return text
		.split("\n")
		.map((line) => line.replace(/#.*/, "").trim())
		.filter(Boolean);
}

function checkDids(dids, source) {
	const bad = dids.filter((d) => !DID_RE.test(d));
	if (bad.length) throw new Error(`${source}: not a DID: ${bad.join(", ")}`);
	return dids;
}

/**
 * The Atmosphere allowlist for this build.
 * @param {{ env?: Record<string, string | undefined>, home?: string, readFile?: (path: string) => string | null }} [deps]
 * @returns {{ organizers: string[], contributors: string[], contributorSource: string }}
 */
export function signinAllowlist({ env = process.env, home = homedir(), readFile = defaultReadFile } = {}) {
	const organizers = checkDids(splitList(env.ORGANIZER_DIDS), "ORGANIZER_DIDS");
	const deploying = Boolean(env.WORKERS_CI || env.EMDASH_REQUIRE_ORGANIZERS === "1");
	const cutover = env.EMDASH_CUTOVER === "1";

	if ((deploying || cutover) && organizers.length === 0) {
		throw new Error("ORGANIZER_DIDS is empty: refusing to build or run a deployable EmDash site without an admin allowlist.");
	}
	if (cutover) return { organizers, contributors: [], contributorSource: "none (cutover: organizers only)" };

	if (env.CONTRIBUTOR_DIDS !== undefined) {
		return { organizers, contributors: checkDids(splitList(env.CONTRIBUTOR_DIDS), "CONTRIBUTOR_DIDS"), contributorSource: "CONTRIBUTOR_DIDS" };
	}
	const file = env.CONTRIBUTOR_DIDS_FILE || join(home, ".config", "buildtreat", "contributor-dids.txt");
	const text = readFile(file);
	if (text === null) {
		if (deploying) {
			throw new Error(
				`No contributor list: ${file} is missing. Create it (one DID per line) or set CONTRIBUTOR_DIDS= (empty) to deploy without contributors.`,
			);
		}
		return { organizers, contributors: [], contributorSource: "none" };
	}
	const contributors = checkDids(parseDidFile(text), file);
	// An empty or truncated file is a mistake, not "no contributors": that's
	// what an explicit empty CONTRIBUTOR_DIDS= is for.
	if (deploying && contributors.length === 0) {
		throw new Error(`${file} lists no DIDs. Fix it, or set CONTRIBUTOR_DIDS= (empty) to deploy without contributors.`);
	}
	return { organizers, contributors, contributorSource: file };
}

function defaultReadFile(path) {
	return existsSync(path) ? readFileSync(path, "utf8") : null;
}
