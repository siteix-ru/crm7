<script lang="ts">
  interface Props {
    title: string;
    color?: string;
  }

  let { title, color = '#6b7280' }: Props = $props();
</script>

<span class="badge" style="--badge-color: {color}">{title}</span>

<style>
  .badge {
    display: inline-block;
    padding: 2px 10px;
    border-radius: 999px;
    font-size: 12px;
    font-weight: 500;
    color: color-mix(in srgb, var(--badge-color) 80%, var(--text));
    background: color-mix(in srgb, var(--badge-color) 12%, var(--surface));
    border: 1px solid color-mix(in srgb, var(--badge-color) 30%, var(--border));
    white-space: nowrap;
  }

  :global(:root[data-theme='dark']) .badge {
    color: color-mix(in srgb, var(--badge-color) 55%, var(--text));
    background: color-mix(in srgb, var(--badge-color) 18%, var(--surface));
  }
</style>
