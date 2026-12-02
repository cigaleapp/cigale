<svelte:options runes={true} />

<script lang="ts">
	import enquiry from '#lib/../enquiries/wellbeing.json' with { type: 'json' };
	import { tables } from '#lib/idb.svelte.js';
	import FormSurvey from '#lib/FormSurvey.svelte';
</script>

<FormSurvey
	survey={enquiry.surveys.find((s) => s.survey.key === 'peb_knowledge')!.survey}
	fillout={tables.Fillout.state.at(0)}
/>
