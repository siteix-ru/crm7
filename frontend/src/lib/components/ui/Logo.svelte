<script module lang="ts">
  let nextLogoId = 0;
</script>

<script lang="ts">
  interface Props {
    size?: number;
  }

  let { size = 28 }: Props = $props();

  // Уникальный id: иначе мобильная копия ссылается на градиент
  // из скрытого десктопного рейла и квадрат логотипа не закрашивается.
  const gradientId = `crm-logo-gradient-${++nextLogoId}`;
</script>

<svg viewBox="0 0 64 64" width={size} height={size} role="img" aria-label="CRM7">
  <defs>
    <linearGradient id={gradientId} x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#3b82f6" />
      <stop offset="1" stop-color="#1d4ed8" />
    </linearGradient>
  </defs>
  <rect width="64" height="64" rx="14" fill={`url(#${gradientId})`} />
  <path
    d="M18 10h28a8 8 0 0 1 8 8v22a8 8 0 0 1-8 8H34l-11 10V48h-5a8 8 0 0 1-8-8V18a8 8 0 0 1 8-8z"
    fill="#ffffff"
  />
  <path
    d="M23 21h18L30 38"
    fill="none"
    stroke="#1d4ed8"
    stroke-width="5.2"
    stroke-linecap="round"
    stroke-linejoin="round"
  />
</svg>
