/**
 * Client-side view of the gathering plugin's registration form definition:
 * which fields show for the answers so far, and the initial answers. The
 * server re-validates everything (the plugin's `validateAnswers`); this only
 * drives what the guest sees. `form-view.test.ts` pins parity with the
 * plugin's own `visibleFields`.
 */

export type FieldType =
	| "text"
	| "email"
	| "textarea"
	| "number"
	| "tel"
	| "url"
	| "date"
	| "select"
	| "radio"
	| "checkbox"
	| "checkbox-group"
	| "hidden"
	| "agreement"
	| "heading";

export interface FormField {
	id: string;
	type: FieldType;
	label: string;
	name: string;
	placeholder?: string;
	helpText?: string;
	required: boolean;
	options?: Array<{ label: string; value: string }>;
	defaultValue?: string;
	width: "full" | "half";
	condition?: { field: string; op: "eq" | "neq" | "filled" | "empty"; value?: string };
	validation?: { minLength?: number; maxLength?: number; min?: number; max?: number };
	agreement?: { title: string; body: string; version: string };
}

export interface FormDefinition {
	name: string;
	slug: string;
	pages: Array<{ title?: string; fields: FormField[] }>;
	settings: { deadline: string | null; submitLabel: string; declineLabel: string; confirmationMessage: string };
}

export type AnswerValue = string | number | boolean | string[] | null;
export type Answers = Record<string, AnswerValue | undefined>;

function filled(value: unknown): boolean {
	return !(value === null || value === undefined || value === "" || value === false || (Array.isArray(value) && value.length === 0));
}

function matches(field: FormField, answers: Answers): boolean {
	const c = field.condition;
	if (!c) return true;
	const v = answers[c.field];
	const target = c.value ?? "";
	switch (c.op) {
		case "filled":
			return filled(v);
		case "empty":
			return !filled(v);
		case "eq":
			return Array.isArray(v) ? v.includes(target) : String(v ?? "") === target;
		case "neq":
			return Array.isArray(v) ? !v.includes(target) : String(v ?? "") !== target;
	}
}

export const allFields = (form: FormDefinition): FormField[] => form.pages.flatMap((p) => p.fields);

/** Names of the visible fields; a hidden controller hides its dependants whatever their op. */
export function visibleNames(form: FormDefinition, answers: Answers): Set<string> {
	const shown = new Set<string>();
	for (const field of allFields(form)) {
		if (field.condition && !shown.has(field.condition.field)) continue;
		if (matches(field, answers)) shown.add(field.name);
	}
	return shown;
}

/**
 * Starting answers: the guest's saved registration if any, else each field's
 * default. Agreements start unchecked unless the saved registration accepted
 * the same version (a new version must be accepted again).
 */
export function initialAnswers(
	form: FormDefinition,
	saved: { answers: Record<string, unknown>; agreements: Record<string, string> } | null,
): Answers {
	const out: Answers = {};
	for (const f of allFields(form)) {
		if (f.type === "heading") continue;
		if (f.type === "agreement") {
			out[f.name] = saved?.agreements[f.name] !== undefined && saved.agreements[f.name] === f.agreement?.version;
			continue;
		}
		const prior = saved?.answers[f.name];
		if (prior !== undefined && prior !== null) {
			out[f.name] = prior as AnswerValue;
		} else if (f.type === "checkbox-group") {
			out[f.name] = [];
		} else if (f.type === "checkbox") {
			out[f.name] = false;
		} else {
			out[f.name] = f.defaultValue ?? "";
		}
	}
	return out;
}

/** What to post: only visible fields, so hidden answers never reach the server. */
export function submittedAnswers(form: FormDefinition, answers: Answers): Record<string, AnswerValue> {
	const visible = visibleNames(form, answers);
	const out: Record<string, AnswerValue> = {};
	for (const f of allFields(form)) {
		if (f.type === "heading" || !visible.has(f.name)) continue;
		out[f.name] = answers[f.name] ?? null;
	}
	return out;
}
