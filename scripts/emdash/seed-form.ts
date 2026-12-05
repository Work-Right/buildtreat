/**
 * Today's registration form (src/lib/registration/RegistrationForm.svelte +
 * registration.ts validation), expressed as an EmDash gathering-plugin form
 * definition. Field names are the D1 column names, so the plugin's buildtreat
 * import maps existing registrations onto it 1:1. Copy comes from content.ts.
 *
 * Regenerate the committed seed after changing content.ts or REG_DEADLINE:
 *   node scripts/emdash/seed-form.ts
 *
 * One deliberate difference: travel support used to be asked only of people
 * whose survey travel answer wasn't "yes". The survey isn't coming to EmDash,
 * so the question is asked of everyone and is required. "I can cover it" is
 * one tap, and it's what makes `neq none` a sound condition for the
 * amount and contingency follow-ups.
 */

import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { codeOfConduct, dietaryOptions, registration, supportNeeds, travelModes, waiver } from '../../src/lib/content.ts';

/** Mirrors SUPPORT_MAX in src/lib/registration/registration.ts (pinned by seed-form.test.ts). */
const SUPPORT_MAX = 100_000;

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
export const SEED_PATH = resolve(REPO_ROOT, 'emdash/seed/registration-form.json');

// The subset of the plugin's FormDefinition this form uses (src/forms/types.ts there).
interface Option {
	label: string;
	value: string;
}
interface Field {
	id: string;
	type: 'text' | 'email' | 'textarea' | 'number' | 'tel' | 'radio' | 'checkbox-group' | 'agreement' | 'heading';
	label: string;
	name: string;
	placeholder?: string;
	helpText?: string;
	required: boolean;
	validation?: { min?: number; max?: number };
	options?: Option[];
	width: 'full' | 'half';
	condition?: { field: string; op: 'neq'; value: string };
	agreement?: { title: string; body: string; version: string };
}
export interface SeedFormDefinition {
	name: string;
	slug: string;
	pages: Array<{ title?: string; fields: Field[] }>;
	settings: { deadline: string | null; submitLabel: string; declineLabel: string; confirmationMessage: string };
}

const s = registration.sections;

function field(name: string, type: Field['type'], label: string, extra: Partial<Field> = {}): Field {
	return { id: name, type, label, name, required: false, width: 'full', ...extra };
}

function heading(name: string, label: string, helpText?: string): Field {
	return field(`h_${name}`, 'heading', label, helpText ? { helpText } : {});
}

const options = (list: ReadonlyArray<{ id: string; label: string }>): Option[] =>
	list.map((o) => ({ label: o.label, value: o.id }));

const needsSupport = { field: 'support_need', op: 'neq', value: 'none' } as const;

export function registrationFormDefinition(deadline: string | null): SeedFormDefinition {
	return {
		name: 'Registration',
		slug: 'registration',
		settings: {
			deadline,
			submitLabel: registration.submit,
			declineLabel: registration.decline,
			confirmationMessage: registration.registeredTitle
		},
		pages: [
			{
				title: registration.formTitle,
				fields: [
					heading('contact', s.contact.head),
					field('name', 'text', s.contact.name, { required: true }),
					field('email', 'email', s.contact.email, { required: true }),
					field('phone', 'tel', s.contact.phone, { placeholder: s.contact.phoneHint }),

					heading('food', s.food.head, s.food.hint),
					field('dietary', 'checkbox-group', s.food.head, { options: options(dietaryOptions) }),
					field('dietary_other', 'text', s.food.other, { placeholder: s.food.otherHint }),

					heading('emergency', s.emergency.head),
					field('emergency_name', 'text', s.emergency.name, {
						required: true,
						placeholder: s.emergency.nameHint,
						width: 'half'
					}),
					field('emergency_phone', 'tel', s.emergency.phone, {
						required: true,
						placeholder: s.emergency.phoneHint,
						width: 'half'
					}),

					heading('accessibility', s.accessibility.head, s.accessibility.hint),
					field('accessibility', 'textarea', s.accessibility.label, { placeholder: s.accessibility.placeholder }),

					heading('notes', s.notes.head, s.notes.hint),
					field('notes', 'text', s.notes.head, { placeholder: s.notes.placeholder }),

					heading('travel', s.travel.head, s.travel.hint),
					field('travel_mode', 'radio', s.travel.head, { options: options(travelModes) }),
					field('travel_arrival', 'text', s.travel.arriving, { placeholder: s.travel.arrivingHint, width: 'half' }),
					field('travel_departure', 'text', s.travel.leaving, { placeholder: s.travel.leavingHint, width: 'half' }),
					field('travel_details', 'text', s.travel.details, { placeholder: s.travel.detailsHint }),

					heading('support', s.support.head, s.support.lead),
					field('support_need', 'radio', s.support.need, { required: true, options: options(supportNeeds) }),
					field('support_amount', 'number', s.support.amount, {
						required: true,
						helpText: s.support.amountHint,
						placeholder: '600',
						validation: { min: 1, max: SUPPORT_MAX },
						condition: needsSupport
					}),
					field('support_contingent', 'radio', s.support.contingent, {
						required: true,
						options: [
							{ label: s.support.contingentYes, value: 'yes' },
							{ label: s.support.contingentNo, value: 'no' }
						],
						condition: needsSupport
					}),

					heading('agreements', s.agreements.head),
					field('waiver', 'agreement', s.agreements.waiver, {
						required: true,
						// v2 has no text to read: it's a commitment to sign the real waivers.
						agreement: { title: waiver.title, body: s.agreements.waiver, version: waiver.version }
					}),
					field('coc', 'agreement', s.agreements.coc, {
						required: true,
						agreement: { title: codeOfConduct.title, body: codeOfConduct.body, version: codeOfConduct.version }
					})
				]
			}
		]
	};
}

function regDeadline(): string | null {
	const wrangler = readFileSync(resolve(REPO_ROOT, 'wrangler.jsonc'), 'utf8');
	return /"REG_DEADLINE"\s*:\s*"([^"]+)"/.exec(wrangler)?.[1] ?? null;
}

if (import.meta.main) {
	writeFileSync(SEED_PATH, JSON.stringify(registrationFormDefinition(regDeadline()), null, '\t') + '\n');
	console.log(`Wrote ${SEED_PATH}`);
}
