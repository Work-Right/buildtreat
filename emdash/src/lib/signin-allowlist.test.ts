import { describe, expect, it } from "vitest";
import { parseDidFile, signinAllowlist } from "../../signin-allowlist.mjs";

const ORG = "did:plc:aaaaaaaaaaaaaaaaaaaaaaaa";
const A = "did:plc:bbbbbbbbbbbbbbbbbbbbbbbb";
const B = "did:web:example.com";
const noFile = () => null;

describe("parseDidFile", () => {
	it("reads one DID per line with # comments", () => {
		expect(parseDidFile(`# contributors\n${A}  # alice.example\n\n${B}\n`)).toEqual([A, B]);
	});
});

describe("signinAllowlist", () => {
	it("reads contributors from the file, organizers from env", () => {
		const out = signinAllowlist({ env: { ORGANIZER_DIDS: ORG, EMDASH_REQUIRE_ORGANIZERS: "1" }, home: "/h", readFile: (p: string) => (p === "/h/.config/buildtreat/contributor-dids.txt" ? `${A}\n${B}` : null) });
		expect(out.organizers).toEqual([ORG]);
		expect(out.contributors).toEqual([A, B]);
	});

	it("CONTRIBUTOR_DIDS wins over the file, and an empty value means none", () => {
		const readFile = () => `${A}`;
		expect(signinAllowlist({ env: { ORGANIZER_DIDS: ORG, CONTRIBUTOR_DIDS: B }, readFile }).contributors).toEqual([B]);
		expect(signinAllowlist({ env: { ORGANIZER_DIDS: ORG, EMDASH_REQUIRE_ORGANIZERS: "1", CONTRIBUTOR_DIDS: "" }, readFile: noFile }).contributors).toEqual([]);
	});

	it("refuses a deploy with no contributor source, but dev runs without one", () => {
		expect(() => signinAllowlist({ env: { ORGANIZER_DIDS: ORG, EMDASH_REQUIRE_ORGANIZERS: "1" }, readFile: noFile })).toThrow(/No contributor list/);
		expect(() => signinAllowlist({ env: { ORGANIZER_DIDS: ORG, WORKERS_CI: "1" }, readFile: noFile })).toThrow(/No contributor list/);
		expect(signinAllowlist({ env: {}, readFile: noFile })).toMatchObject({ organizers: [], contributors: [] });
		const onlyComments = () => "# nobody yet\n";
		expect(() => signinAllowlist({ env: { ORGANIZER_DIDS: ORG, EMDASH_REQUIRE_ORGANIZERS: "1" }, readFile: onlyComments })).toThrow(/lists no DIDs/);
		expect(signinAllowlist({ env: { ORGANIZER_DIDS: ORG }, readFile: onlyComments }).contributors).toEqual([]);
	});

	it("refuses a deploy or cutover without organizers", () => {
		expect(() => signinAllowlist({ env: { EMDASH_REQUIRE_ORGANIZERS: "1", CONTRIBUTOR_DIDS: A }, readFile: noFile })).toThrow(/ORGANIZER_DIDS is empty/);
		expect(() => signinAllowlist({ env: { EMDASH_CUTOVER: "1" }, readFile: noFile })).toThrow(/ORGANIZER_DIDS is empty/);
	});

	it("admits organizers only during cutover (the first sign-in on a fresh database becomes Admin)", () => {
		expect(signinAllowlist({ env: { ORGANIZER_DIDS: ORG, EMDASH_CUTOVER: "1", CONTRIBUTOR_DIDS: A }, readFile: noFile }).contributors).toEqual([]);
	});

	it("rejects anything that isn't a DID", () => {
		expect(() => signinAllowlist({ env: { CONTRIBUTOR_DIDS: "alice.bsky.social" }, readFile: noFile })).toThrow(/not a DID: alice.bsky.social/);
		expect(() => signinAllowlist({ env: {}, readFile: () => "did:plc:short" })).toThrow(/not a DID/);
	});
});
