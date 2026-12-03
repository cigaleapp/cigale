<script lang="ts">
	import type { Fillout, Survey } from './schemas/surveys.js';

	import { tables } from './idb.svelte';
	import MetadataForm from './MetadataForm.svelte';

	interface Props {
		questionnaireId: string;
		survey: typeof Survey.infer;
		fillout: undefined | typeof Fillout.infer;
	}

	const { survey, fillout }: Props = $props();

	let completed = $state(false);

	const section = $derived(
		survey.sections.find((section, i) =>
			fillout?.currentSection ? section.key === fillout.currentSection : i === 0
		)
	);

	const questions = $derived(section.questions.map((qid) => survey.questions[qid]));

	const defs = $derived(
		section.questions.map((qid) =>
			tables.Metadata.getFromState(ensureNamespacedMetadataId(qid, questionnaireId))!
		)
	);

	const answers = $derived(
		Object.fromEntries(defs.map((id) => fillout?.answers.find((a) => a.question === id)))
	);

	const Done = Symbol('Done');
	async function nextSection() {
		if (!fillout) return;
		if (!survey.sections) return Done;

		const currently = survey.sections.findIndex((s) => s.key === section.key);

		const candidates = survey.sections.slice(currently + 1);

		for (const candidate of candidates) {
			if (!candidate.skip) return candidate;

			const skipping = await candidate.skip.evaluate({
				answers: Object.fromEntries(
					fillout.answers.map(({ question, answer }) => [
						removeNamespaceFromMetadataId(question),
						answer,
					])
				),
			});

			if (!skipping) return candidate;
		}

		return Done;
	}

	async function saveAnswer(questionId: NamespacedMetadataID, value: RuntimeValue | undefined) {
		completed = (await nextSection()) === Done;

		await tables.Fillout.set({
			id: fillout?.id ?? makeId('Fillout'),
			questionnaire: questionnaireId,
			startedAt: fillout?.startedAt ?? new Date(),
			completedAt: completed ? new Date() : null,
			currentSection: section?.key,
			answers: [
				...(fillout?.answers ?? []),
				{
					answeredAt: new Date(),
					question: questionId,
					answer: value ?? null,
				},
			],
		});
	}
</script>

<div class="form">
	<header>
		<h1 class="title">{survey.title}</h1>
		<div class="description">
			<Markdown source={survey.description} />
		</div>
	</header>

	{#if section}
		<section class="form-section">
			{#if section.title}
				<h2 class="title">{section.title}</h2>
			{/if}
			<div class="description">
				<Markdown source={section.description} />
			</div>

			<MetadataForm
				{defs}
				values={answers}
				groups={[]}
				order={section.questions.map((qid) =>
					ensureNamespacedMetadataId(qid, questionnaireId)
				)}
				onmetadatachange={async (q, ans) => {
					await saveAnswer(q, ans);
				}}
			/>
		</section>
	{/if}

	<ButtonSecondary
		loading
		onclick={async () => {
			const next = await nextSection();
			if (next === Done) return;
			if (!next) return;

			await tables.Fillout.update(fillout!.id, 'currentSection', next.key);
		}}
	>
		{#if completed}
			Terminé
		{:else}
			Continuer
		{/if}
	</ButtonSecondary>
</div>
