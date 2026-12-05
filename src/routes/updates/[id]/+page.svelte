<script lang="ts">
	import { retreat, siteHome } from '$lib/content';
	import PhotoGallery from '$lib/site/PhotoGallery.svelte';
	import Prose from '$lib/site/Prose.svelte';

	/**
	 * One update on its own page, on the night ground the posts stream stands
	 * on. Its URL is the canonical URL of the standard.site document, so the
	 * head carries the verification link when the update is published.
	 */
	let { data } = $props();
	const u = $derived(data.update);
</script>

<svelte:head>
	<title>{u.title} — {retreat.name}</title>
	<link rel="canonical" href={data.canonical} />
	{#if data.preview}
		<meta name="description" content={data.preview.description} />
		<meta property="og:title" content={data.preview.title} />
		<meta property="og:description" content={data.preview.description} />
		<meta property="og:image" content={data.preview.image} />
		<meta property="og:url" content={data.canonical} />
		<meta property="og:type" content="article" />
		<meta name="twitter:card" content="summary_large_image" />
	{:else}
		<meta name="robots" content="noindex" />
	{/if}
	{#if data.standardSite}
		<link rel="site.standard.document" href={data.standardSite.document} />
		<link rel="site.standard.publication" href={data.standardSite.publication} />
	{/if}
</svelte:head>

<main class="update-page">
	<a class="back" href="/#posts">{siteHome.backHome}</a>
	<article aria-labelledby="update-title">
		<p class="kicker when">
			<time datetime={data.day}>{data.dayLabel}</time>
			<span>{siteHome.posts.update}</span>
			{#if u.visibility === 'invited'}<span>{siteHome.invitedOnlyLabel}</span>{/if}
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
