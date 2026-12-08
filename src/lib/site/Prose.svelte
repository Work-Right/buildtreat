<script lang="ts">
	/**
	 * Organizer-written markdown, rendered server-side by markdown-it with
	 * `html: false` (lib/markdown/render.ts) — safe to inject. Lists are
	 * ledgers: ruled rows, no bullets. `**Label** — value` items are a
	 * label/value pair (`ledger-pair`), `Item — aside` items dim the aside.
	 */
	let { html, measure = '44ch' }: { html: string; measure?: string } = $props();
</script>

{#if html.trim()}
	<div class="prose" style:--measure={measure}>{@html html}</div>
{/if}

<style>
	.prose {
		font-size: 1.0625rem;
		line-height: 1.55;
		color: var(--ink);
		min-width: 0;
	}
	.prose > :global(p),
	.prose > :global(h2),
	.prose > :global(h3),
	.prose > :global(blockquote) {
		max-width: var(--measure);
	}
	/* The lead paragraph speaks; the ones after it are the quieter aside. */
	.prose > :global(p + p) {
		color: var(--ink-70);
	}
	.prose > :global(* + *) {
		margin-top: var(--space-3);
	}
	.prose :global(h2),
	.prose :global(h3) {
		font-family: var(--font-display);
		font-weight: 650;
		letter-spacing: 0.01em;
		text-transform: uppercase;
		font-size: clamp(1.35rem, 4.2vw, 1.9rem);
		line-height: 1;
		color: var(--ink);
	}
	.prose > :global(h2),
	.prose > :global(h3) {
		margin-top: var(--space-4);
	}
	.prose :global(a) {
		color: var(--ink);
		text-decoration: underline;
		text-underline-offset: 3px;
		text-decoration-color: var(--ink-45);
	}
	.prose :global(a:hover) {
		text-decoration-color: var(--ink);
	}
	.prose :global(strong) {
		font-weight: 650;
	}

	/* ── lists are ledgers ── */
	.prose :global(ul),
	.prose :global(ol) {
		list-style: none;
		padding: 0;
		border-bottom: var(--hairline);
		counter-reset: ledger;
		max-width: 46rem;
	}
	.prose :global(li) {
		padding: 0.65rem 0;
		border-top: var(--hairline);
		font-size: 1rem;
		line-height: 1.4;
	}
	.prose :global(li > p) {
		margin: 0;
	}
	.prose :global(li ul),
	.prose :global(li ol) {
		margin-top: 0.65rem;
		border-bottom: 0;
	}
	/* Ordered lists keep their numbers, as quiet tabular figures. */
	.prose :global(ol > li) {
		counter-increment: ledger;
	}
	.prose :global(ol > li::before) {
		content: counter(ledger);
		display: inline-block;
		min-width: 1.6rem;
		color: var(--ink-45);
		font-variant-numeric: tabular-nums;
	}
	/* `**Label** — value`: caps label left, value right (a schedule). */
	.prose :global(li.ledger-pair) {
		display: flex;
		align-items: baseline;
		justify-content: space-between;
		gap: var(--space-3);
		font-size: 0.75rem;
		letter-spacing: 0.1em;
		text-transform: uppercase;
		font-weight: 500;
	}
	.prose :global(.ledger-pair .ledger-label) {
		flex: none;
	}
	.prose :global(.ledger-pair .ledger-value) {
		color: var(--ink-70);
		text-align: right;
		text-wrap: balance;
	}
	/* `Item — aside`: the aside is the quieter half (a packing list). */
	.prose :global(.ledger-aside .ledger-value) {
		color: var(--ink-70);
	}
	.prose :global(.ledger-aside .ledger-value::before) {
		content: ' — ';
	}
	/* ── images from EmDash's rich-text editor (emdash/src/lib/body.ts) ── */
	.prose :global(figure.pt-image) {
		margin: 1.5rem 0;
	}
	.prose :global(figure.pt-image img) {
		display: block;
		max-width: 100%;
		height: auto;
	}
	.prose :global(figure.pt-image figcaption) {
		margin-top: 0.5rem;
		font-size: 0.875rem;
		opacity: 0.6;
	}
	/* ── builders block: people in a hairline grid (lib/markdown/builders.ts) ── */
	/* One per row on phones, two per row from 40rem: the bio runs the card's
	   full width under the avatar, name and handle. */
	.prose :global(ul.builders) {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		column-gap: var(--space-5);
		max-width: none;
	}
	@media (min-width: 40rem) {
		.prose :global(ul.builders) {
			grid-template-columns: repeat(2, minmax(0, 1fr));
		}
	}
	.prose :global(li.builder) {
		display: grid;
		grid-template-columns: auto 1fr;
		grid-template-rows: auto auto 1fr;
		column-gap: 1rem;
		row-gap: 0.3rem;
		align-content: start;
		padding: 1.1rem 0;
		min-width: 0;
	}
	.prose :global(.builder-ring) {
		grid-row: 1 / span 2;
		align-self: center;
		display: grid;
		place-items: center;
		width: 4.5rem;
		height: 4.5rem;
		border-radius: 999px;
		border: 1px solid var(--ink-45);
		overflow: hidden;
		font-size: 0.875rem;
		font-weight: 600;
		letter-spacing: 0.08em;
		color: var(--ink-70);
	}
	.prose :global(.builder-ring img) {
		width: 100%;
		height: 100%;
		object-fit: cover;
	}
	.prose :global(.builder-name) {
		align-self: end;
		font-family: var(--font-display);
		font-weight: 650;
		letter-spacing: 0.01em;
		font-size: clamp(1.35rem, 4.2vw, 1.9rem);
		line-height: 1;
		text-transform: uppercase;
		overflow-wrap: anywhere;
		color: var(--ink);
	}
	.prose :global(.builder-name-handle) {
		text-transform: none;
	}
	.prose :global(a.builder-name) {
		text-decoration: none;
	}
	.prose :global(a.builder-name:hover) {
		text-decoration: underline;
		text-underline-offset: 4px;
	}
	.prose :global(.builder-handle) {
		font-size: 0.875rem;
		color: var(--ink-70);
		overflow-wrap: anywhere;
	}
	.prose :global(a.builder-handle) {
		color: var(--ink-70);
		text-decoration: none;
	}
	.prose :global(a.builder-handle:hover) {
		color: var(--ink);
		text-decoration: underline;
	}
	.prose :global(.builder-bio) {
		grid-column: 1 / -1;
		margin-top: 0.5rem;
		font-size: 0.9375rem;
		line-height: 1.4;
		color: var(--ink-70);
		overflow-wrap: anywhere;
	}
	.prose :global(.builder-placeholder) {
		font-style: italic;
		color: var(--ink-45);
	}
	.prose :global(li.builder-error) {
		display: block;
		font-size: 0.875rem;
		color: var(--ink-70);
	}
	@media (min-width: 900px) {
		.prose :global(li.ledger-pair) {
			font-size: var(--text-fact);
			letter-spacing: var(--track-fact);
		}
	}
</style>
