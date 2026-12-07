/**
 * Whether the forms plugin will render a form: it exists and is active.
 *
 * The plugin's `<Form>` renders nothing for a missing or paused form, so the
 * page asks first and shows its own line instead of an empty space. Same
 * in-process call the component makes (the public `definition` route); any
 * failure reads as unavailable.
 */

/** EmDash's in-process dispatcher for public plugin routes (`emdash/plugin-utils`). */
export type PublicRouteHandler = (pluginId: string, method: string, path: string, request: Request) => Promise<unknown>;

export const FORMS_PLUGIN_ID = "emdash-forms";

export async function formIsOpen(handler: PublicRouteHandler | undefined, slug: string, origin: string): Promise<boolean> {
	if (!handler) return false;
	try {
		const request = new Request(new URL(`/_emdash/api/plugins/${FORMS_PLUGIN_ID}/definition`, origin), {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({ id: slug }),
		});
		const payload = await handler(FORMS_PLUGIN_ID, "POST", "/definition", request);
		if (typeof payload !== "object" || payload === null) return false;
		const { success, data } = payload as { success?: unknown; data?: unknown };
		return success === true && typeof data === "object" && data !== null && (data as { status?: unknown }).status === "active";
	} catch (error) {
		console.error("forms definition failed", error);
		return false;
	}
}
