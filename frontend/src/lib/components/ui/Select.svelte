<script lang="ts">
  import type { Snippet } from 'svelte';

  interface Props {
    label?: string;
    value?: string | number;
    disabled?: boolean;
    name?: string;
    id?: string;
    ariaLabel?: string;
    ariaInvalid?: boolean;
    ariaDescribedby?: string;
    children?: Snippet;
  }

  let {
    label = '',
    value = $bindable(''),
    disabled = false,
    name = '',
    id,
    ariaLabel,
    ariaInvalid,
    ariaDescribedby,
    children
  }: Props = $props();
</script>

<label class="field">
  {#if label}
    <span class="label">{label}</span>
  {/if}
  <select
    bind:value
    {disabled}
    {name}
    {id}
    aria-label={ariaLabel}
    aria-invalid={ariaInvalid ? 'true' : undefined}
    aria-describedby={ariaDescribedby}
  >
    {@render children?.()}
  </select>
</label>

<style>
  .field {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
  }

  .label {
    font-size: var(--font-md);
    color: var(--text-description);
  }

  select {
    width: 100%;
    height: var(--control-height);
    padding: 0 var(--space-3);
    border: 1px solid var(--field-border);
    border-radius: var(--radius-sm);
    background: var(--surface);
    color: var(--text);
    font: inherit;
    font-size: var(--font-md);
    outline: none;
  }

  select:focus {
    border-color: var(--primary-border);
    box-shadow: inset 0 0 0 2px var(--focus-soft);
  }

  select:disabled {
    background: var(--fill-tertiary);
    color: var(--text-description);
    cursor: not-allowed;
  }
</style>
