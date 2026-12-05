<script lang="ts">
	import { enhance } from '$app/forms';
	import Icon from '$lib/ui/Icon.svelte';

	/**
	 * standard.site publishing status. Public updates publish on save in the
	 * background; Sync now reconciles everything and reports the result here.
	 * Off (no app password) → says what's missing instead of a button.
	 */
	let {
		configured,
		publication,
		message
	}: {
		configured: boolean;
		/** The publication's AT-URI when configured. */
		publication: string | null;
		message: string | null;
	} = $props();

	let syncing = $state(false);
</script>

<section class="std" aria-labelledby="std-head">
	<h2 class="kicker head" id="std-head">standard.site</h2>
	{#if configured}
		<p class="note">
			Public updates publish to standard.site when you save them. Invited and hidden updates never do.
		</p>
		<div class="row">
			<form
				method="POST"
				action="?/standardSync"
				use:enhance={() => {
					syncing = true;
					return async ({ update }) => {
						await update({ reset: false });
						syncing = false;
					};
				}}
			>
				<button class="ghost" disabled={syncing}><Icon name="arrow-right" size={14} /> {syncing ? 'Syncing…' : 'Sync now'}</button>
			</form>
			{#if publication}
				<a class="quiet" href={`https://pdsls.dev/${publication}`} target="_blank" rel="noopener noreferrer">View record <Icon name="arrow-right" size={13} /></a>
			{/if}
		</div>
		<p class="status" role="status">{message ?? ''}</p>
	{:else}
		<p class="note">Off. Set the <code>STANDARD_SITE_APP_PASSWORD</code> secret (and <code>STANDARD_SITE_DID</code>) to publish public updates.</p>
	{/if}
</section>

<style>
	.std {
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
	}

	.head {
		color: var(--ink-45);
	}

	.note,
	.status {
		font-size: var(--text-author);
		color: var(--ink-70);
		max-width: 60ch;
	}

	.status:empty {
		display: none;
	}

	code {
		font-size: 0.95em;
	}

	.row {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--space-2) var(--space-3);
	}

	.ghost {
		display: inline-flex;
		align-items: center;
		gap: 0.4rem;
		border: 1.5px solid var(--ink-45);
		border-radius: 999px;
		padding: 0.45rem 1rem;
		font-size: var(--text-author);
		font-weight: 600;
		transition: border-color 0.15s var(--ease-out);
	}

	.ghost:hover:not(:disabled) {
		border-color: var(--ink);
	}

	.ghost:disabled {
		opacity: 0.6;
	}

	.quiet {
		display: inline-flex;
		align-items: center;
		gap: 0.35rem;
		font-size: var(--text-author);
		color: var(--ink-70);
		text-decoration: underline;
		text-underline-offset: 3px;
	}

	.quiet:hover {
		color: var(--ink);
	}
</style>
