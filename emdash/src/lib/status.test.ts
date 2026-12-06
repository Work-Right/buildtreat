import { describe, expect, it } from "vitest";

import { type MeLike, deadlineDisplay, statusView } from "./status";

const base: MeLike = {
	did: "did:plc:ewvi7nxzyoun6zhxrhs64oiz",
	handle: "alice.example",
	tier: "invited",
	gate: { open: true, closesAt: "2026-09-21T06:59:59.000Z", reason: "open" },
	registration: null,
};

describe("statusView", () => {
	it("is null for anonymous visitors", () => {
		expect(statusView(null, null)).toBeNull();
	});

	it("says so honestly when the plugin couldn't answer", () => {
		expect(statusView({ did: base.did }, null)).toEqual({ kind: "unavailable", handle: null });
	});

	it("maps an uninvited guest", () => {
		expect(statusView({ did: base.did }, { ...base, tier: "public", gate: null })).toEqual({
			kind: "not-invited",
			handle: "alice.example",
			waitlist: "none",
		});
	});

	it("carries the guest's waitlist state", () => {
		const view = statusView({ did: base.did }, { ...base, tier: "public", gate: null, waitlist: "member" });
		expect(view).toEqual({ kind: "not-invited", handle: "alice.example", waitlist: "member" });
	});

	it("maps an open registration with its deadline", () => {
		expect(statusView({ did: base.did }, base)).toEqual({
			kind: "open",
			handle: "alice.example",
			deadline: "September 20",
		});
	});

	it("maps confirmed (with agreements), declined, and closed", () => {
		const confirmed = { ...base, registration: { status: "confirmed", agreedAt: "2026-08-30T00:00:00Z" } };
		expect(statusView({ did: base.did }, confirmed)?.kind).toBe("confirmed");
		const noAgreements = { ...base, registration: { status: "confirmed", agreedAt: null } };
		expect(statusView({ did: base.did }, noAgreements)?.kind).toBe("open");
		const declined = { ...base, registration: { status: "declined", agreedAt: null } };
		expect(statusView({ did: base.did }, declined)?.kind).toBe("declined");
		const closed = { ...base, gate: { open: false, closesAt: base.gate!.closesAt, reason: "closed" } };
		expect(statusView({ did: base.did }, closed)?.kind).toBe("closed");
	});

	it("treats organizers as invited, and an open form with no deadline as open", () => {
		const view = statusView({ did: base.did }, { ...base, tier: "organizer", gate: { open: true, closesAt: null, reason: "open" } });
		expect(view).toEqual({ kind: "open", handle: "alice.example", deadline: null });
	});

	it("shows no registration states when no form is active", () => {
		expect(statusView({ did: base.did }, { ...base, gate: null })).toEqual({ kind: "invited", handle: "alice.example" });
	});
});

describe("deadlineDisplay", () => {
	it("formats the deadline as a Pacific calendar day, matching the live strip", () => {
		expect(deadlineDisplay("2026-09-21T06:59:59.000Z")).toBe("September 20");
		expect(deadlineDisplay(null)).toBeNull();
		expect(deadlineDisplay("not a date")).toBeNull();
	});
});
