<script lang="ts" generics="T extends Type = typeof type.string">
	import type { Type } from 'arktype';

	import { type } from 'arktype';

	import { tooltip } from './tooltips.js';

	interface Props {
		label: string;
		value: string;
		help?: string;
		required?: boolean;
		disabled?: boolean;
		discreet?: boolean;
		monospace?: boolean;
		placeholder?: string | { idle: string; focused: string };
		Type?: T;
		type?: 'email' | 'text' | 'password';
		onerror?: (_err: unknown) => void;
		onblur?: (
			_newValue: T['infer'],
			_setValueTo: (_v: T['inferIn']) => void
		) => void | Promise<void>;
	}

	let {
		label,
		discreet,
		monospace,
		disabled = false,
		required,
		help,
		value = $bindable(),
		onblur = () => {},
		onerror,
		placeholder: _placeholder = '',
		type: inputType = 'text',
		Type: Schema = type.string,
	}: Props = $props();

	const placeholder = $derived(
		typeof _placeholder === 'string'
			? { idle: _placeholder, focused: _placeholder }
			: _placeholder
	);

	let focused = $state(false);
</script>

<input
	type={inputType}
	aria-label={label}
	class="inline-input"
	{required}
	{disabled}
	class:monospace
	class:discreet
	placeholder={focused ? placeholder.focused : placeholder.idle}
	use:tooltip={help || (discreet && !_placeholder ? label : undefined)}
	bind:value
	onfocus={() => (focused = true)}
	onblur={async ({ currentTarget }) => {
		focused = false;
		try {
			await onblur(Schema.assert(currentTarget.value), (v) => (value = v));
		} catch (err) {
			onerror?.(err);
		}
	}}
/>

<style>
	.inline-input {
		display: inline-flex;
		width: 100%;
		border: none;
		background-color: transparent;
		/* color: var(--fg-neutral); */
		color: inherit;
		font-size: 1em;
		font-weight: inherit;
		font-family: inherit;
		border-bottom: 2px solid var(--fg-primary);

		transition: all 500ms ease;
	}

	.inline-input:disabled {
		border-color: var(--gay);
		background-color: var(--bg2-neutral);
		cursor: not-allowed;
	}

	.inline-input.monospace {
		font-family: var(--font-mono);
	}

	.inline-input.discreet:not(:hover):not(:focus-visible) {
		border-color: transparent;
	}

	.inline-input:not(:disabled):is(:hover, :focus-visible) {
		border-color: var(--bg-primary);
		outline: none;
	}
</style>
