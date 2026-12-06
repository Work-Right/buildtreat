import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

// The plugin's own implementation, read from the installed package, for parity.
import { visibleFields as pluginVisibleFields } from "../../node_modules/@work-right/emdash-plugin-gathering/src/forms/conditions.ts";

import { type FormDefinition, initialAnswers, submittedAnswers, visibleNames } from "./form-view";

const seed = JSON.parse(
	readFileSync(fileURLToPath(new URL("../../seed/registration-form.json", import.meta.url)), "utf8"),
) as FormDefinition;

const chain: FormDefinition = {
	name: "C",
	slug: "c",
	settings: { deadline: null, submitLabel: "Go", declineLabel: "No", confirmationMessage: "" },
	pages: [
		{
			fields: [
				{ id: "t", type: "radio", label: "T", name: "travel", required: false, width: "full", options: [{ label: "Fly", value: "fly" }, { label: "Drive", value: "drive" }] },
				{ id: "f", type: "text", label: "F", name: "flight", required: false, width: "full", condition: { field: "travel", op: "eq", value: "fly" } },
				{ id: "n", type: "text", label: "N", name: "not_flight", required: false, width: "full", condition: { field: "flight", op: "empty" } },
				{ id: "d", type: "checkbox-group", label: "D", name: "diet", required: false, width: "full", options: [{ label: "V", value: "vegan" }] },
				{ id: "x", type: "text", label: "X", name: "not_vegan", required: false, width: "full", condition: { field: "diet", op: "neq", value: "vegan" } },
			],
		},
	],
};

const cases: Array<[FormDefinition, Record<string, unknown>]> = [
	[chain, {}],
	[chain, { travel: "fly" }],
	[chain, { travel: "fly", flight: "UA1" }],
	[chain, { travel: "drive", flight: "UA1" }],
	[chain, { diet: ["vegan"] }],
	[chain, { diet: [] }],
	[seed, {}],
	[seed, { support_need: "none" }],
	[seed, { support_need: "partial" }],
	[seed, { support_need: "full", support_amount: 500 }],
];

describe("visibleNames", () => {
	it("matches the plugin's visibleFields on every case", () => {
		for (const [form, answers] of cases) {
			const ours = [...visibleNames(form, answers as never)];
			const theirs = pluginVisibleFields(form as never, answers as never).map((f: { name: string }) => f.name);
			expect(ours, JSON.stringify(answers)).toEqual(theirs);
		}
	});
});

describe("initialAnswers", () => {
	it("starts from defaults, empty lists and unchecked boxes", () => {
		const a = initialAnswers(seed, null);
		expect(a.name).toBe("");
		expect(a.dietary).toEqual([]);
		expect(a.waiver).toBe(false);
		expect("h_contact" in a).toBe(false);
	});
	it("prefills a saved registration, keeping agreements only for the same version", () => {
		const waiver = seed.pages[0]!.fields.find((f) => f.name === "waiver")!.agreement!.version;
		const a = initialAnswers(seed, {
			answers: { name: "Alice", dietary: ["vegan"] },
			agreements: { waiver, coc: "old-version" },
		});
		expect(a.name).toBe("Alice");
		expect(a.dietary).toEqual(["vegan"]);
		expect(a.waiver).toBe(true);
		expect(a.coc).toBe(false);
	});
});

describe("submittedAnswers", () => {
	it("posts only visible fields", () => {
		const out = submittedAnswers(chain, { travel: "drive", flight: "UA1", not_flight: "x", diet: [], not_vegan: "y" });
		expect(out).toEqual({ travel: "drive", diet: [], not_vegan: "y" });
	});
});
