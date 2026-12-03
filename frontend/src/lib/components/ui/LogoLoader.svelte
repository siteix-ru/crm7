<script lang="ts">
  import Logo from './Logo.svelte';

  interface Props {
    /** Размер самого знака; кольцо вокруг него занимает в 2.05 раза больше. */
    size?: number;
    label?: string;
    /** Задержка появления: быстрые ответы не показывают мигающий лоадер. */
    delay?: number;
  }

  let { size = 32, label = '', delay = 0 }: Props = $props();

  let ready = $state(false);

  $effect(() => {
    if (delay <= 0) {
      return;
    }

    const timer = setTimeout(() => (ready = true), delay);
    return () => clearTimeout(timer);
  });
</script>

<div
  class="logo-loader"
  class:is-hidden={delay > 0 && !ready}
  style="--mark-size: {size}px"
  role="status"
  aria-live="polite"
>
  <span class="badge">
    <svg class="ring" viewBox="0 0 100 100" aria-hidden="true">
      <circle class="track" cx="50" cy="50" r="46" />
      <circle class="arc" cx="50" cy="50" r="46" />
    </svg>
    <Logo {size} />
  </span>
  {#if label}
    <span class="label">{label}</span>
  {:else}
    <span class="sr-only">Загрузка…</span>
  {/if}
</div>

<style>
  .logo-loader {
    display: inline-flex;
    flex-direction: column;
    align-items: center;
    gap: var(--space-3);
    color: var(--muted);
    transition: opacity 0.15s ease;
  }

  .logo-loader.is-hidden {
    opacity: 0;
  }

  /* Кольцо шире знака: половина диагонали квадрата (0.707 × size)
     должна оставаться внутри окружности, иначе углы наезжают на дугу. */
  .badge {
    position: relative;
    display: grid;
    place-items: center;
    width: calc(var(--mark-size) * 2.05);
    height: calc(var(--mark-size) * 2.05);
  }

  .ring {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    animation: logo-loader-spin 1.1s linear infinite;
  }

  .ring circle {
    fill: none;
    stroke-width: 5;
    stroke-linecap: round;
  }

  .track {
    stroke: color-mix(in srgb, var(--primary) 14%, transparent);
  }

  .arc {
    /* 66 + 224 ≈ длина окружности r=46 — четверть оборота. */
    stroke: var(--primary);
    stroke-dasharray: 66 224;
  }

  .label {
    font-size: var(--font-sm);
    line-height: 1.4;
  }

  .sr-only {
    position: absolute;
    width: 1px;
    height: 1px;
    margin: -1px;
    padding: 0;
    overflow: hidden;
    clip: rect(0 0 0 0);
    white-space: nowrap;
    border: 0;
  }

  @keyframes logo-loader-spin {
    to {
      transform: rotate(360deg);
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .ring {
      animation: none;
    }

    .arc {
      stroke-dasharray: 289;
      opacity: 0.4;
    }
  }
</style>
