<script lang="ts">
  import type { Snippet } from 'svelte';
  import PageToolbar from '../layout/PageToolbar.svelte';

  /**
   * Каркас страницы настроек: шапка `PageToolbar` и колонка контента.
   *
   * Внутреннего сайдбара здесь нет намеренно: разделы настроек — это отдельные
   * пункты основного бокового меню, и вторая навигация на странице дублировала бы его.
   */
  interface Props {
    title: string | Snippet;
    description?: string;
    leading?: Snippet;
    tabs?: Snippet;
    actions?: Snippet;
    primary?: Snippet;
    meta?: Snippet;
    actionsLabel?: string;
    children: Snippet;
  }

  let {
    title,
    description = '',
    leading,
    tabs,
    actions,
    primary,
    meta,
    actionsLabel = 'Действия раздела',
    children
  }: Props = $props();
</script>

<section class="page page-wide settings-page">
  <PageToolbar {title} {description} {leading} {tabs} {actions} {primary} {meta} {actionsLabel} />

  <div class="settings-body">
    {@render children()}
  </div>
</section>

<style>
  .settings-page {
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
    width: 100%;
  }

  .settings-body {
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
    min-width: 0;
  }

  /*
   * Страницы настроек размечают блоки классом `card`, но собственных правил
   * у него нет. Даём общий контейнер здесь, чтобы карточки не сливались с
   * фоном. Локальные `.card` компонентов (например ModuleSettings) сильнее и
   * сохраняют свой вид.
   */
  .settings-body :global(.card) {
    padding: var(--space-5);
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
    background: var(--surface);
    box-shadow: var(--shadow-sm);
    min-width: 0;
  }

  /* Форма — не ссылка: подсветка при наведении здесь только путает. */
  .settings-body :global(.card:hover) {
    border-color: var(--border);
    box-shadow: var(--shadow-sm);
  }
</style>
