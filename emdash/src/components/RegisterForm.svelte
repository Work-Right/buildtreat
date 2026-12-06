<script lang="ts">
	/**
	 * Registration on the EmDash site: renders the gathering plugin's active form
	 * definition in the live site's registration look (RegistrationForm.svelte's
	 * shell and styles), and posts through the site (`/api/register`,
	 * `/api/decline`), which forwards to the plugin as the signed-in guest. The
	 * plugin validates; field errors come back keyed by field name.
	 */
	import { registration as copy } from '$lib/content';
	import {
		type Answers,
		type FormDefinition,
		type FormField,
		allFields,
		initialAnswers,
		submittedAnswers,
		visibleNames
	} from '../lib/form-view';

	let {
		definition,
		saved = null,
		status = null
	}: {
		definition: FormDefinition;
		saved?: { answers: Record<string, unknown>; agreements: Record<string, string> } | null;
		/** The guest's current registration status, if any. */
		status?: 'confirmed' | 'declined' | null;
	} = $props();

	// The form's own working copy; the props only seed it.
	// svelte-ignore state_referenced_locally
	let answers = $state<Answers>(initialAnswers(definition, saved));
	let errors = $state<Record<string, string>>({});
	let formError = $state<string | null>(null);
	let busy = $state<'register' | 'decline' | null>(null);
	let openDocs = $state<Record<string, boolean>>({});

	const visible = $derived(visibleNames(definition, answers));

	/** Fields grouped into sections at each heading. */
	const sections = $derived.by(() => {
		const out: Array<{ heading: FormField | null; fields: FormField[] }> = [];
		for (const f of allFields(definition)) {
			if (f.type === 'heading' || out.length === 0) out.push({ heading: f.type === 'heading' ? f : null, fields: [] });
			if (f.type !== 'heading') out[out.length - 1]!.fields.push(f);
		}
		return out;
	});

	function toggle(name: string, value: string) {
		const cur = Array.isArray(answers[name]) ? (answers[name] as string[]) : [];
		answers[name] = cur.includes(value) ? cur.filter((v) => v !== value) : [...cur, value];
	}

	async function post(path: '/api/register' | '/api/decline', body: unknown) {
		const res = await fetch(path, {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify(body)
		});
		const data = (await res.json().catch(() => null)) as { error?: string; details?: { errors?: Record<string, string> } } | null;
		return { ok: res.ok, data };
	}

	async function submit(event: SubmitEvent) {
		event.preventDefault();
		if (busy) return;
		busy = 'register';
		errors = {};
		formError = null;
		try {
			const { ok, data } = await post('/api/register', { answers: submittedAnswers(definition, answers) });
			if (ok) {
				location.assign('/');
				return;
			}
			errors = data?.details?.errors ?? {};
			formError = data?.error ?? 'Something went wrong — try again';
			// Move focus to the first field with an error so screen readers hear it.
			const first = allFields(definition).find((f) => errors[f.name]);
			if (first) document.getElementById(`f-${first.name}`)?.focus();
		} catch {
			formError = 'Couldn’t reach the server — check your connection and try again';
		} finally {
			busy = null;
		}
	}

	async function decline() {
		if (busy) return;
		busy = 'decline';
		formError = null;
		try {
			const { ok, data } = await post('/api/decline', {});
			if (ok) {
				location.assign('/');
				return;
			}
			formError = data?.error ?? 'Something went wrong — try again';
		} catch {
			formError = 'Couldn’t reach the server — check your connection and try again';
		} finally {
			busy = null;
		}
	}

	/** Help text longer than this is shown as a lead paragraph under the heading. */
	const LEAD_AT = 60;

	/** A field labelled like its section heading only repeats it: keep it for screen readers, hide it visually. */
	const repeats = (section: { heading: FormField | null }, f: FormField) =>
		section.heading !== null && section.heading.label.trim().toLowerCase() === f.label.trim().toLowerCase();

	const inputType = (f: FormField) =>
		f.type === 'email' || f.type === 'tel' || f.type === 'url' || f.type === 'date' || f.type === 'number' ? f.type : 'text';
</script>

<div class="doc">
	<div class="band">
		<img src="/media/hero-portrait.png" alt="" />
		<div class="scrim" aria-hidden="true"></div>
		<div class="grain" aria-hidden="true"></div>
		<p class="kicker band-kicker">{copy.formKicker}</p>
	</div>

	<div class="head">
		<h1 class="display title">{status === 'confirmed' ? copy.registeredTitle : copy.formTitle}</h1>
		<p class="sub">{copy.formSub}</p>
	</div>

	<form class="body" novalidate onsubmit={submit}>
		{#each sections as section, s (s)}
			{@const shown = section.fields.filter((f) => visible.has(f.name))}
			{#if shown.length || section.heading}
				<section>
					{#if section.heading}
						{@const help = section.heading.helpText ?? ''}
						<div class="sec-head">
							<span class="kicker">{section.heading.label}</span>
							{#if help && help.length <= LEAD_AT}<span class="hint">{help}</span>{/if}
						</div>
						<!-- Longer help is a lead paragraph, as the live form's travel-support intro. -->
						{#if help.length > LEAD_AT}<p class="lead">{help}</p>{/if}
					{/if}
					<div class="fields">
						{#each shown as f (f.name)}
							<div class="cell" class:half={f.width === 'half'}>
								{#if f.type === 'agreement'}
									<ul class="agree">
										<li class="row">
											<div class="check-row">
												<label class="check">
													<input
														id={`f-${f.name}`}
														type="checkbox"
														checked={answers[f.name] === true}
														onchange={(e) => (answers[f.name] = e.currentTarget.checked)}
														aria-invalid={errors[f.name] ? 'true' : undefined}
														aria-describedby={errors[f.name] ? `e-${f.name}` : undefined}
													/>
													<span class="ring" aria-hidden="true"></span>
													<span class="text">{f.label}</span>
												</label>
												{#if f.agreement && f.agreement.body.trim() && f.agreement.body.trim() !== f.label.trim()}
													<button
														type="button"
														class="read"
														aria-expanded={openDocs[f.name] === true}
														aria-controls={`d-${f.name}`}
														onclick={() => (openDocs[f.name] = !openDocs[f.name])}>{copy.sections.agreements.read}</button
													>
												{/if}
												{#if f.agreement}<span class="ver">{f.agreement.version}</span>{/if}
											</div>
											{#if f.agreement && f.agreement.body.trim() !== f.label.trim()}
												<div class="doc-body" id={`d-${f.name}`} hidden={openDocs[f.name] !== true}>
													<p class="doc-title">{f.agreement.title}</p>
													{#each f.agreement.body.split('\n\n') as para, i (i)}<p>{para}</p>{/each}
												</div>
											{/if}
										</li>
									</ul>
								{:else if f.type === 'radio' || f.type === 'checkbox-group' || f.type === 'select'}
									<fieldset class="field" aria-invalid={errors[f.name] ? 'true' : undefined} aria-describedby={errors[f.name] ? `e-${f.name}` : undefined}>
										<legend class="kicker lbl" class:visually-hidden={repeats(section, f)}>{f.label}</legend>
										<div class="chips" id={`f-${f.name}`} tabindex="-1">
											{#each f.options ?? [] as opt (opt.value)}
												<label class="chip">
													{#if f.type === 'checkbox-group'}
														<input
															type="checkbox"
															value={opt.value}
															checked={Array.isArray(answers[f.name]) && (answers[f.name] as string[]).includes(opt.value)}
															onchange={() => toggle(f.name, opt.value)}
														/>
													{:else}
														<input
															type="radio"
															name={f.name}
															value={opt.value}
															checked={answers[f.name] === opt.value}
															onchange={() => (answers[f.name] = opt.value)}
														/>
													{/if}
													<span>{opt.label}</span>
												</label>
											{/each}
										</div>
										{#if f.helpText}<span class="hint">{f.helpText}</span>{/if}
									</fieldset>
								{:else if f.type === 'checkbox'}
									<label class="check">
										<input
											id={`f-${f.name}`}
											type="checkbox"
											checked={answers[f.name] === true}
											onchange={(e) => (answers[f.name] = e.currentTarget.checked)}
										/>
										<span class="ring" aria-hidden="true"></span>
										<span class="text">{f.label}</span>
									</label>
								{:else if f.type !== 'hidden'}
									<label class="field">
										<span class="kicker lbl" class:visually-hidden={repeats(section, f)}>{f.label}</span>
										{#if f.type === 'textarea'}
											<textarea
												id={`f-${f.name}`}
												class="input textarea"
												rows="3"
												placeholder={f.placeholder ?? ''}
												value={String(answers[f.name] ?? '')}
												oninput={(e) => (answers[f.name] = e.currentTarget.value)}
												aria-invalid={errors[f.name] ? 'true' : undefined}
												aria-describedby={errors[f.name] ? `e-${f.name}` : undefined}
											></textarea>
										{:else}
											<input
												id={`f-${f.name}`}
												class="input"
												type={inputType(f)}
												placeholder={f.placeholder ?? ''}
												value={String(answers[f.name] ?? '')}
												oninput={(e) => (answers[f.name] = e.currentTarget.value)}
												aria-invalid={errors[f.name] ? 'true' : undefined}
												aria-describedby={errors[f.name] ? `e-${f.name}` : undefined}
											/>
										{/if}
										{#if f.helpText}<span class="hint">{f.helpText}</span>{/if}
									</label>
								{/if}
								{#if errors[f.name]}<p class="error" id={`e-${f.name}`} role="alert">{errors[f.name]}</p>{/if}
							</div>
						{/each}
					</div>
				</section>
			{/if}
		{/each}

		<div class="submit">
			{#if formError}<p class="flash" role="alert">{formError}</p>{/if}
			<button class="pill" type="submit" disabled={busy !== null}>
				{busy === 'register' ? copy.saving : definition.settings.submitLabel}
			</button>
			<p class="hint">{copy.submitHint}</p>
			{#if status !== 'declined'}
				<button class="quiet" type="button" onclick={decline} disabled={busy !== null}>
					{status === 'confirmed' ? copy.declineAfter : definition.settings.declineLabel}
				</button>
			{/if}
			<a class="quiet" href="/">← Retreat home</a>
		</div>
	</form>
</div>

<style>
	.doc { position: relative; min-height: 100dvh; background: var(--ground); }
	.band { position: relative; height: 34vh; min-height: 300px; overflow: hidden; }
	.band img { width: 100%; height: 100%; object-fit: cover; object-position: 50% 35%; }
	.band .scrim { position: absolute; inset: 0; background: linear-gradient(to bottom, rgba(11,9,8,0.1) 0%, rgba(11,9,8,0.35) 45%, rgba(11,9,8,1) 100%); }
	.band .grain { position: absolute; inset: 0; background: url('/media/grain.png'); background-size: 340px; opacity: 0.07; mix-blend-mode: overlay; pointer-events: none; }
	.band-kicker { position: absolute; top: calc(var(--space-3) + env(safe-area-inset-top)); left: var(--gutter); }
	.head { padding: 0 var(--gutter); margin-top: -3.2rem; position: relative; max-width: 42rem; }
	.title { font-size: clamp(2.2rem, 7.5vw, 3.6rem); }
	.sub { margin-top: var(--space-2); color: var(--ink-70); font-size: 0.9375rem; line-height: 1.45; max-width: 34ch; }
	.body { padding: var(--space-4) var(--gutter) calc(var(--space-5) + env(safe-area-inset-bottom)); display: grid; gap: var(--space-5); max-width: 42rem; }
	section { display: grid; gap: var(--space-3); }
	.sec-head { display: flex; justify-content: space-between; align-items: baseline; padding-top: var(--space-2); border-top: var(--hairline); }
	.fields { display: grid; grid-template-columns: 1fr 1fr; gap: var(--space-3); }
	.cell { grid-column: 1 / -1; min-width: 0; display: grid; gap: 0.35rem; }
	.cell.half { grid-column: auto; }
	.hint { font-size: var(--text-author); color: var(--ink-45); }
	.lead { font-size: 0.9375rem; line-height: 1.5; color: var(--ink-70); max-width: 40ch; }
	.field { display: grid; gap: 0.35rem; border: 0; padding: 0; margin: 0; min-width: 0; }
	.lbl { color: var(--ink-70); }
	legend.lbl { padding: 0; margin-bottom: 0.5rem; }
	.input { width: 100%; background: transparent; border: 0; border-bottom: 1px solid var(--ink-45); border-radius: 0; padding: 0.55rem 0; font: inherit; font-size: 1.125rem; color: var(--ink); }
	.input::placeholder { color: var(--ink-45); }
	.input:focus { outline: none; border-bottom-color: var(--ink); }
	.textarea { resize: none; line-height: 1.4; font-size: 1rem; }
	.chips { display: flex; flex-wrap: wrap; gap: 0.5rem; }
	.chips:focus { outline: none; }
	.chip { position: relative; border: 1px solid var(--ink-45); border-radius: 999px; padding: 0.45rem 0.85rem; font-size: 0.8125rem; color: var(--ink-70); cursor: pointer; transition: background 0.2s var(--ease-out), color 0.2s var(--ease-out); }
	.chip input { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
	.chip:has(input:checked) { background: var(--ink); color: var(--on-pill); border-color: var(--ink); font-weight: 600; }
	.chip:has(input:focus-visible) { outline: 2px solid var(--ink); outline-offset: 3px; }
	.agree { list-style: none; padding: 0; margin: 0; }
	.row { padding: 0.85rem 0; border-top: var(--hairline); border-bottom: var(--hairline); }
	.check-row { display: flex; flex-wrap: wrap; align-items: center; gap: 0.9rem; }
	.check { display: flex; align-items: center; gap: 0.9rem; cursor: pointer; }
	.check input { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
	.ring { flex: none; width: 1.15rem; height: 1.15rem; border-radius: 999px; border: 1.75px solid currentcolor; transition: background 0.2s var(--ease-out); }
	.check input:checked + .ring { background: var(--ink); box-shadow: inset 0 0 0 3px var(--ground); }
	.check input:focus-visible + .ring { outline: 2px solid var(--ink); outline-offset: 3px; }
	.text { font-size: 0.9375rem; line-height: 1.35; }
	.read { background: none; border: 0; padding: 0; color: var(--ink-70); text-decoration: underline; text-underline-offset: 3px; font: inherit; font-size: var(--text-author); cursor: pointer; }
	.read:hover { color: var(--ink); }
	.ver { color: var(--ink-45); font-size: 0.75rem; letter-spacing: 0.1em; text-transform: uppercase; }
	.doc-body { margin: var(--space-2) 0 0 2.05rem; display: grid; gap: var(--space-2); color: var(--ink-70); font-size: 0.9375rem; line-height: 1.5; max-width: 60ch; }
	.doc-body[hidden] { display: none; }
	.doc-title { color: var(--ink); font-weight: 550; }
	.error { font-size: var(--text-author); color: var(--ink); }
	.flash { padding: 0.65rem 0; border-top: var(--hairline); border-bottom: var(--hairline); font-size: var(--text-author); line-height: 1.5; color: var(--ink-70); }
	.submit { display: grid; gap: var(--space-2); justify-items: center; }
	.submit .hint { color: var(--ink-70); }
	.quiet { background: none; border: 0; padding: 0; font: inherit; font-size: var(--text-author); color: var(--ink-70); text-decoration: underline; text-underline-offset: 3px; cursor: pointer; }
	.quiet:hover { color: var(--ink); }
	@media (max-width: 520px) {
		.cell.half { grid-column: 1 / -1; }
	}
</style>
