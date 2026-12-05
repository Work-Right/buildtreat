<script lang="ts">
	import RegistrationFlow from '$lib/registration/RegistrationFlow.svelte';
	import RetreatHome from '$lib/site/RetreatHome.svelte';
	import SignInSheet from '$lib/auth/SignInSheet.svelte';
	import { onMount } from 'svelte';
	import { page } from '$app/state';

	let { data, form } = $props();

	let sheetOpen = $state(false);

	// `/?signin` (where `/attendee` sends signed-out visitors) opens the
	// sheet on arrival — the hero has no sign-in pill during the retreat. A
	// failed OAuth round trip (`?error=`) reopens it too, so the error shows
	// somewhere even when no pill is on the page.
	onMount(() => {
		if (!data.user && (page.url.searchParams.has('signin') || data.authError)) sheetOpen = true;
	});
</script>

{#if data.registerMode && data.registrationMode}
	<RegistrationFlow {data} {form} />
{:else}
	<div inert={sheetOpen}>
		<RetreatHome {data} {form} onsignin={() => (sheetOpen = true)} />
	</div>
	<SignInSheet open={sheetOpen} onclose={() => (sheetOpen = false)} error={data.authError} knownUser={data.knownUser} />
{/if}
