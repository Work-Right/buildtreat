<script lang="ts">
	import { retreat, siteHome } from "$lib/content";
	import type { SitePostView } from "$lib/server/site/page";
	import PhotoGallery from "$lib/site/PhotoGallery.svelte";
	import Prose from "$lib/site/Prose.svelte";

	/**
	 * One update on its own page: the live `routes/updates/[id]/+page.svelte`
	 * minus SvelteKit (the head lives in `Base.astro`). Mirror markup or style
	 * changes made there before cutover.
	 */
	let { post }: { post: Extract<SitePostView, { kind: "update" }> } = $props();
	const u = $derived(post.update);
</script>

<main class="update-page">
	<a class="back" href="/#posts">{siteHome.backHome}</a>
	<article aria-labelledby="update-title">
		<p class="kicker when">
			<time datetime={post.datetime}>{post.dateLabel}</time>
			<span>{siteHome.posts.update}</span>
			{#if u.visibility === "invited"}<span>{siteHome.invitedOnlyLabel}</span>{/if}
		</p>
		<h1 class="display title" id="update-title">{u.title}</h1>
		<Prose html={u.html} measure="60ch" />
		<PhotoGallery photos={u.photos} />
	</article>
	<footer class="foot">
		<a href="/">{retreat.name}</a>
	</footer>
</main>

<style>
	.update-page {
		position: relative;
		isolation: isolate;
		min-height: 100dvh;
		display: flex;
		flex-direction: column;
		gap: var(--space-5);
		padding: calc(var(--space-4) + env(safe-area-inset-top)) var(--gutter) var(--space-5);
		background: var(--ground);
	}
	/* Flat ground carries the grain at the flat-surface blend. */
	.update-page::after {
		content: '';
		position: fixed;
		inset: 0;
		z-index: -1;
		background: url('/media/grain.png');
		background-size: 340px;
		opacity: 0.05;
		mix-blend-mode: screen;
		pointer-events: none;
	}
	article {
		display: grid;
		gap: var(--space-3);
		width: 100%;
		max-width: 52rem;
		padding-top: var(--space-3);
		border-top: var(--hairline);
	}
	.back,
	.foot a {
		width: max-content;
		font-size: var(--text-author);
		color: var(--ink-70);
		text-decoration: underline;
		text-underline-offset: 3px;
	}
	.back:hover,
	.foot a:hover {
		color: var(--ink);
	}
	.when {
		display: flex;
		flex-wrap: wrap;
		gap: 0.35rem 1rem;
		color: var(--ink-70);
	}
	/* The documented title ramp (the organizer gate's mini-hero size). */
	.title {
		font-size: clamp(2.2rem, 7.5vw, 3.6rem);
		max-width: 22ch;
	}
	.foot {
		margin-top: auto;
		padding-top: var(--space-3);
		border-top: var(--hairline);
		max-width: 52rem;
	}
</style>
