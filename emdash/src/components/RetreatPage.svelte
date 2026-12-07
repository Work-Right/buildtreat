<script lang="ts">
	import { onMount } from 'svelte';
	import SignInSheet from '$lib/auth/SignInSheet.svelte';
	import Status from './Status.svelte';
	import type { StatusView } from '../lib/status';
	import { retreat, siteHome } from '$lib/content';
	import type { SiteData } from '$lib/server/site/page';
	import { goldenAnchors, goldenBlocks } from '$lib/site/golden';
	import EveningNav, { type NavEntry } from '$lib/site/EveningNav.svelte';
	import EveningRegion from '$lib/site/EveningRegion.svelte';
	import HomeHero from '$lib/site/HomeHero.svelte';
	import LeadSection from '$lib/site/LeadSection.svelte';
	import PhotoGallery from '$lib/site/PhotoGallery.svelte';
	import PostsStream from '$lib/site/PostsStream.svelte';
	import SiteSection from '$lib/site/SiteSection.svelte';
	import WhosComing from '$lib/site/WhosComing.svelte';

	/**
	 * The EmDash site's retreat home: the live site's `RetreatHome.svelte` without
	 * SvelteKit (route types, form actions, the OAuth client). Same regions, nav,
	 * layout and styles. The status strip's state comes from the page, which
	 * asks the gathering plugin about the signed-in guest (`lib/status.ts`).
	 */
	let {
		site,
		signedIn,
		canSignIn = false,
		status = null
	}: {
		site: SiteData;
		signedIn: boolean;
		/** Offer the hero's sign-in pill, which opens the live site's sign-in sheet. */
		canSignIn?: boolean;
		/** Null for anonymous visitors: no strip. */
		status?: StatusView | null;
	} = $props();

	// The sheet lives here (not in the Astro page): islands can't receive callbacks.
	let signInOpen = $state(false);

	// `/?signin` (where `/attendee` sends signed-out visitors, and where a
	// failed OAuth round trip lands as `?signin=failed`) opens the sheet on
	// arrival: the hero has no sign-in pill once the retreat starts. As the
	// live `routes/+page.svelte` does.
	onMount(() => {
		if (canSignIn && !signedIn && new URL(location.href).searchParams.has('signin')) signInOpen = true;
	});

	// The server already filtered by tier; this only orders the page. The
	// invited view opens on logistics, then the public story.
	const plan = $derived(site.sections.filter((s) => s.visibility === 'invited'));
	const story = $derived(site.sections.filter((s) => s.visibility === 'public'));

	// Golden hour as regions: photo sections lead full-bleed, the rest pair
	// up on the golden light; one evening-clock line per region.
	const blocks = $derived(goldenBlocks([...plan, ...story]));
	const navLabel: Record<string, string> = { plan: siteHome.nav.plan, story: siteHome.nav.story };

	// A region with nothing in it has no entry.
	const entries = $derived.by(() => {
		const list: NavEntry[] = goldenAnchors(blocks).map((a) => ({ id: a.anchor, label: navLabel[a.anchor], ...a.clock }));
		if (site.attendees.length) list.push({ id: 'who', label: siteHome.nav.who, ...siteHome.evening.blue });
		if (site.posts.length) list.push({ id: 'posts', label: siteHome.nav.posts, ...siteHome.evening.night });
		return list;
	});
	// One stop isn't a journey: the nav appears once there are two places to go.
	const showNav = $derived(entries.length >= 2);

	let headH = $state(0);
</script>

<div class="retreat-home" style:--rail-top={headH ? `${headH}px` : null}>
	<div bind:clientHeight={headH}>
		<HomeHero compact={site.tier === 'invited'} showSignIn={canSignIn && !signedIn && site.phase === 'before'} editor={site.editor} phase={site.phase} hasPosts={site.posts.length > 0} onsignin={() => (signInOpen = true)} />
		{#if status}<Status view={status} />{/if}
	</div>

	{#if showNav}
		<EveningNav {entries} place="top" />
		<EveningNav {entries} place="gutter" />
	{/if}

	<main>
		{#each blocks as block, i (i)}
			{#if block.kind === 'lead'}
				<LeadSection section={block.section} clock={block.clock} strip={block.strip} id={block.anchor ?? undefined} eager={i === 0} />
			{:else}
				<!-- Golden runs straight into night only when it is last and there is no blue hour. -->
				<EveningRegion light="golden" clock={block.clock} deepen={i === blocks.length - 1 && !site.attendees.length}>
					{#if block.feature}
						<!-- The lead's other photos beside the section after it (text first on mobile). -->
						<div class="feature" id={block.feature.anchor ?? undefined}>
							<SiteSection section={block.feature.section} />
							<PhotoGallery photos={block.feature.photos} layout="column" />
						</div>
					{/if}
					{#each block.groups as group, g (g)}
						<div class="group" id={group.anchor ?? undefined}>
							{#each group.sections as section, k (section.id)}
								<!-- Pairs, never orphans: an odd last section takes the whole row. -->
								{@const span = k === group.sections.length - 1 && group.sections.length % 2 === 1}
								<div class="cell" class:span><SiteSection {section} {span} /></div>
							{/each}
						</div>
					{/each}
				</EveningRegion>
			{/if}
		{/each}
		{#if site.unavailable || !site.sections.length}
			<EveningRegion light="golden" deepen={!site.attendees.length}>
				<p class="more-soon">{siteHome.moreSoon}</p>
			</EveningRegion>
		{/if}

		<WhosComing attendees={site.attendees} />
		<PostsStream posts={site.posts} />
	</main>

	<SignInSheet open={signInOpen} onclose={() => (signInOpen = false)} />

	<!-- The page's contentinfo, outside <main>, standing on the night ground. -->
	<footer class="site-foot">
		<p class="foot">
			{retreat.organizerLead} (<a href={retreat.organizerLink}>@{retreat.organizerHandle}</a>) {retreat.organizerTail}
		</p>
		<p class="foot future">{siteHome.futureLead} <a href="/future-retreats">{siteHome.futureLink}</a></p>
	</footer>
</div>

<style>
	.retreat-home {
		position: relative;
		/* Each region's light runs on under the next; clip it at the page's end.
		   `clip` (not `hidden`) makes no scroll container, so sticky nav works. */
		overflow: clip;
	}
	@media (prefers-reduced-motion: no-preference) {
		:global(html:has(.retreat-home)) {
			scroll-behavior: smooth;
		}
	}
	.group {
		display: grid;
		gap: var(--space-5);
		scroll-margin-top: 4rem;
	}
	.group + .group {
		margin-top: calc(var(--space-5) * 1.6);
	}
	.cell {
		min-width: 0;
	}
	.feature {
		display: grid;
		gap: var(--space-4);
		scroll-margin-top: 4rem;
	}
	.feature + .group {
		margin-top: calc(var(--space-5) * 1.4);
	}
	/* The night ground under the credit: a closing line, not another region.
	   Every region before it already ends at (or near) the ground. */
	.site-foot {
		position: relative;
		isolation: isolate;
		background: var(--ground);
		padding: var(--space-3) var(--gutter) calc(var(--space-4) + env(safe-area-inset-bottom));
	}
	.site-foot::after {
		content: '';
		position: absolute;
		inset: 0;
		z-index: -1;
		pointer-events: none;
		background: url('/media/grain.png');
		background-size: 340px;
		opacity: 0.05;
		mix-blend-mode: screen;
	}
	.more-soon {
		color: var(--ink-70);
		padding: var(--space-3) 0;
		border-top: var(--hairline);
		border-bottom: var(--hairline);
		max-width: 44ch;
	}
	.foot {
		padding-top: var(--space-3);
		border-top: var(--hairline);
		font-size: var(--text-author);
		color: var(--ink-70);
	}
	.foot a {
		color: var(--ink);
		text-decoration: underline;
		text-underline-offset: 3px;
		text-decoration-color: var(--ink-45);
	}
	.foot a:hover {
		text-decoration-color: var(--ink);
	}
	@media (min-width: 900px) {
		.group {
			grid-template-columns: 1fr 1fr;
			column-gap: calc(var(--space-5) * 1.5);
			row-gap: calc(var(--space-5) * 1.4);
		}
		.cell.span {
			grid-column: 1 / -1;
		}
		.feature {
			grid-template-columns: 1.25fr 1fr;
			column-gap: calc(var(--space-5) * 1.5);
			align-items: start;
		}
	}
	/* The second line is a sentence, not another ledger row: no rule above it. */
	.foot.future {
		border-top: 0;
		padding-top: var(--space-1);
	}
	@media (min-width: 1180px) {
		.site-foot .foot {
			margin-right: calc(11.5rem + var(--space-5));
		}
	}
</style>
