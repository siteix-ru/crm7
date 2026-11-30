<script lang="ts">
  import type { FullAutoFill } from 'svelte/elements';

  interface Props {
    label?: string;
    type?: string;
    value?: string;
    placeholder?: string;
    error?: string;
    autocomplete?: FullAutoFill;
    name?: string;
    disabled?: boolean;
    inputmode?: 'none' | 'text' | 'decimal' | 'numeric' | 'tel' | 'search' | 'email' | 'url';
    min?: string | number;
    max?: string | number;
    step?: string | number;
    maxlength?: number;
    required?: boolean;
    ariaLabel?: string;
    ariaInvalid?: boolean;
    ariaDescribedby?: string;
    id?: string;
    list?: string;
    onblur?: (event: FocusEvent) => void;
    inline?: boolean;
  }

  let {
    label = '',
    type = 'text',
    value = $bindable(''),
    placeholder = '',
    error = '',
    autocomplete,
    name = '',
    disabled = false,
    inputmode,
    min,
    max,
    step,
    maxlength,
    required = false,
    ariaLabel,
    ariaInvalid,
    ariaDescribedby,
    id,
    list,
    onblur,
    inline = false
  }: Props = $props();

  const errorId = `input-error-${Math.random().toString(36).slice(2, 9)}`;
  const describedBy = $derived(
    [ariaDescribedby, error !== '' ? errorId : ''].filter(Boolean).join(' ') || undefined
  );
  const invalid = $derived(error !== '' || ariaInvalid === true);
</script>

<label class="field" class:inline>
  {#if label}
    <span class="label">{label}</span>
  {/if}
  <input
    {type}
    bind:value
    {placeholder}
    {autocomplete}
    {name}
    {disabled}
    {inputmode}
    {min}
    {max}
    {step}
    {maxlength}
    {required}
    {id}
    {list}
    aria-label={ariaLabel}
    aria-invalid={invalid ? 'true' : undefined}
    aria-describedby={describedBy}
    class:invalid={Boolean(error)}
    {onblur}
  />
  {#if error}
    <span class="error" id={errorId}>{error}</span>
  {/if}
</label>

<style>
  .field {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
  }

  .field.inline {
    display: grid;
    grid-template-columns: minmax(140px, 0.8fr) minmax(0, 1.4fr);
    gap: var(--space-3);
    align-items: center;
    padding: var(--space-2) 0;
    border-bottom: 1px solid var(--border-secondary);
  }

  .field.inline .label {
    color: var(--muted);
    font-size: var(--font-sm);
  }

  .field.inline .error {
    grid-column: 2;
  }

  .label {
    font-size: var(--font-md);
    color: var(--text-description);
  }

  input {
    height: var(--control-height);
    padding: 0 var(--space-3);
    border: 1px solid var(--field-border);
    border-radius: var(--radius-sm);
    background: var(--surface);
    outline: none;
    transition: border-color 0.15s ease, box-shadow 0.15s ease;
  }

  input:focus {
    border-color: var(--primary-border);
    box-shadow: inset 0 0 0 2px var(--focus-soft);
  }

  input.invalid {
    border-color: var(--danger);
  }

  input:disabled {
    background: var(--fill-tertiary);
    color: var(--text-description);
    cursor: not-allowed;
  }

  .error {
    font-size: var(--font-xs);
    color: var(--danger);
  }
</style>
