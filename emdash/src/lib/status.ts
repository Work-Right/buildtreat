/**
 * The status strip's state for a signed-in guest, from the gathering plugin's
 * `me` response. Mirrors the live StatusStrip's rules:
 * - confirmed only counts once the agreements are recorded;
 * - organizers count as invited;
 * - a closed gate shows the closed line (late passes reopen it in the plugin);
 * - an uninvited guest sees the waitlist: the join form, or "on the waitlist".
 */

export interface MeLike {
	did: string;
	handle: string | null;
	tier: "organizer" | "invited" | "public";
	gate: { open: boolean; closesAt: string | null; reason: string } | null;
	registration: { status: string; agreedAt: string | null } | null;
	/** `"member"` while the guest has a waiting waitlist entry (plugin 0.5+). */
	waitlist?: "none" | "member";
}

export type StatusView =
	| { kind: "unavailable"; handle: string | null }
	| { kind: "not-invited"; handle: string | null; waitlist: "none" | "member" }
	| { kind: "invited"; handle: string | null }
	| { kind: "open"; handle: string | null; deadline: string | null }
	| { kind: "confirmed"; handle: string | null }
	| { kind: "declined"; handle: string | null }
	| { kind: "closed"; handle: string | null };

const pacificDay = new Intl.DateTimeFormat("en-US", { month: "long", day: "numeric", timeZone: "America/Los_Angeles" });

/** "September 20": the deadline as a Pacific calendar day, like the live site's `deadlineStatus().display`. */
export function deadlineDisplay(closesAt: string | null): string | null {
	if (!closesAt) return null;
	const ms = Date.parse(closesAt);
	return Number.isNaN(ms) ? null : pacificDay.format(new Date(ms));
}

/** Null for anonymous visitors; `unavailable` when the plugin couldn't answer. */
export function statusView(guest: { did: string } | null, me: MeLike | null): StatusView | null {
	if (!guest) return null;
	if (!me) return { kind: "unavailable", handle: null };
	const handle = me.handle;
	if (me.tier === "public") return { kind: "not-invited", handle, waitlist: me.waitlist === "member" ? "member" : "none" };
	const reg = me.registration;
	if (reg?.status === "confirmed" && reg.agreedAt !== null) return { kind: "confirmed", handle };
	if (reg?.status === "declined") return { kind: "declined", handle };
	if (!me.gate) return { kind: "invited", handle };
	if (!me.gate.open) return { kind: "closed", handle };
	return { kind: "open", handle, deadline: deadlineDisplay(me.gate.closesAt) };
}
