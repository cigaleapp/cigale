<script lang="ts">
	import type { NamespacedMetadataID } from './schemas/common.js';
	import type { RuntimeValue } from './schemas/metadata.js';
	import type { Fillout, Survey } from './schemas/surveys.js';

	import { generateId } from '#lib/database.js';
	import { Metadata } from '#lib/schemas/metadata.js';

	import ButtonSecondary from './ButtonSecondary.svelte';
	import { tables } from './idb.svelte';
	import Markdown from './Markdown.svelte';
	import MetadataForm from './MetadataForm.svelte';
	import {
		ensureNamespacedMetadataId,
		removeNamespaceFromMetadataId,
	} from './schemas/metadata.js';

	interface Props {
		survey: typeof Survey.infer;
		fillout: undefined | typeof Fillout.infer;
	}

	const { survey, fillout }: Props = $props();

	let completed = $state(false);

	const section = $derived(
		survey.sections.find((section, i) => fillout.currentSection === section.key) ??
			survey.sections[0]
	);


	const defs = $derived(
		section.questions.map((qid) =>
			Metadata.from({
				id: ensureNamespacedMetadataId(qid, 'feur'),
				...survey.questions[qid]!,
				presentation: 'buttons',
				_optionsCount: survey.questions[qid].options?.length ?? 0,
			})
		)
	);


	$inspect(defs[0]);

	const answers = $derived(defs.map((def) => fillout?.answers.find((a) => a.question === def.id)));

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
			id: fillout?.id ?? generateId('Fillout'),
			questionnaire: 'feur',
			startedAt: fillout?.startedAt ?? new Date(),
			completedAt: completed ? new Date() : null,
			currentSection: section?.key,
			answers: [
				...(fillout?.answers ?? []).filter((a) => a.question !== questionId),
				{
					answeredAt: new Date(),
					question: questionId,
					answer: value,
				},
			].map((a) => ({
				...a,
				answer: a.answer !== null ? JSON.stringify(a.answer) : null,
			})),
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
				order={section.questions.map((qid) => ensureNamespacedMetadataId(qid, 'feur'))}
				options={Object.fromEntries(
					defs.map((def) => [def.id, def.type === 'enum' ? def.options : undefined])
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
