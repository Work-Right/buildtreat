/**
 * Call the gathering plugin's routes in-process, as the signed-in guest.
 *
 * The caller's `id` is the guest's verified DID: the plugin's `didFromUser()`
 * accepts a DID-shaped caller id because only in-process server code can pass
 * one (EmDash's HTTP dispatch sets callers from real sessions, whose user ids
 * are ULIDs). See the plugin README's "Identity model". Never pass a DID that
 * didn't come from `getGuest()`.
 */
import type { Guest } from "./guest/guest";

export const PLUGIN_ID = "gathering";

export type PluginResult<T> =
	| { success: true; data: T }
	| { success: false; status?: number; error?: { code?: string; message?: string; details?: unknown } };

type Caller = { id: string; email: string; name: string | null; role: number; createdAt: Date };
type HandleRoute = (
	pluginId: string,
	method: string,
	path: string,
	request: Request,
	caller: Caller | null,
) => Promise<unknown>;
export type RunWithRuntime = <R>(run: (runtime: { handlePluginApiRoute: HandleRoute }) => Promise<R>) => Promise<R>;

/**
 * EmDash's documented way for site code to reach the runtime (works on
 * anonymous requests too). Imported lazily: `emdash/middleware` pulls in
 * Astro virtual modules, which only exist inside the Astro build.
 */
const defaultRunWithRuntime: RunWithRuntime = async (run) => {
	const { withEmDashRuntime } = await import("emdash/middleware");
	return withEmDashRuntime(run as never) as never;
};

/** Subscriber-level (10) caller whose id is the guest's DID. */
export function guestCaller(guest: Guest): Caller {
	return { id: guest.did, email: "", name: null, role: 10, createdAt: new Date(0) };
}

export async function callGathering<T>(
	input: {
		guest: Guest | null;
		method: "GET" | "POST";
		path: string;
		/** GET input: EmDash reads a GET route's input from the query string. */
		query?: Record<string, string>;
		body?: unknown;
		origin: string;
	},
	runWithRuntime: RunWithRuntime = defaultRunWithRuntime,
): Promise<PluginResult<T>> {
	const path = input.path.replace(/^\/+/, "");
	const url = new URL(`${input.origin}/_emdash/api/plugins/${PLUGIN_ID}/${path}`);
	for (const [key, value] of Object.entries(input.query ?? {})) url.searchParams.set(key, value);
	const request = new Request(url, {
		method: input.method,
		headers: { "content-type": "application/json" },
		...(input.method === "POST" ? { body: JSON.stringify(input.body ?? {}) } : {}),
	});
	const result = await runWithRuntime((rt) =>
		rt.handlePluginApiRoute(PLUGIN_ID, input.method, `/${path}`, request, input.guest ? guestCaller(input.guest) : null),
	);
	return result as PluginResult<T>;
}

/** HTTP status for a failed plugin result (the plugin's own, else 500). */
export function failureStatus(result: { status?: number; error?: { code?: string } }): number {
	if (typeof result.status === "number") return result.status;
	switch (result.error?.code) {
		case "UNAUTHORIZED":
			return 401;
		case "FORBIDDEN":
			return 403;
		case "NOT_FOUND":
			return 404;
		case "BAD_REQUEST":
		case "VALIDATION_ERROR":
			return 400;
		default:
			return 500;
	}
}

/** A raw route's result (`response: "raw"`): EmDash's `pluginResponse()` envelope. */
export interface RawPluginResponse {
	__emdashPluginResponse: true;
	status: number;
	headers: Array<[string, string]>;
	body: { kind: "text"; value: string } | { kind: "bytes"; value: Uint8Array } | null;
}

export function isRawPluginResponse(value: unknown): value is RawPluginResponse {
	return typeof value === "object" && value !== null && (value as { __emdashPluginResponse?: unknown }).__emdashPluginResponse === true;
}
