<script lang="ts">
  import { onMount } from 'svelte';
  import { ApiError } from '../../lib/api/client';
  import { listModules, type ModuleItem, type ModuleRole } from '../../lib/api/admin';
  import { appSettings } from '../../lib/stores/app-settings.svelte';
  import { auth } from '../../lib/stores/auth.svelte';
  import { router } from '../../lib/router.svelte';
  import { settingsBadgeId } from '../../lib/dev/page-badges';
  import SettingsShell from '../../lib/components/settings/SettingsShell.svelte';
  import ToolbarMenu from '../../lib/components/layout/ToolbarMenu.svelte';
  import LogoLoader from '../../lib/components/ui/LogoLoader.svelte';
  import ModuleSettings from '../../lib/components/settings/ModuleSettings.svelte';

  let moduleItems = $state<ModuleItem[]>([]);
  let roleItems = $state<ModuleRole[]>([]);
  let modulesLoading = $state(false);
  let modulesError = $state('');

  const canManageTech = $derived(auth.can('roles.manage'));

  const settingsRoute = $derived.by(() => {
    const parts = router.current.path.split('/').filter(Boolean);
    const sub = parts[2] ? decodeURIComponent(parts[2]) : '';
    return { sub };
  });

  const moduleCode = $derived(
    moduleItems.some((module) => module.code === settingsRoute.sub)
      ? settingsRoute.sub
      : (moduleItems[0]?.code ?? '')
  );

  const activeModule = $derived(
    moduleItems.find((item) => item.code === moduleCode) ?? null
  );

  // Модули в выпадающем меню шапки: включённые сверху, отключённые — ниже чертой.
  const moduleMenuItems = $derived.by(() => {
    type MenuEntry = {
      id: string;
      label: string;
      icon: string;
      radio: boolean;
      checked: boolean;
      title: string;
      separator?: boolean;
      onclick: () => void;
    };

    const toItem = (module: ModuleItem): MenuEntry => ({
      id: module.code,
      label: module.title,
      icon: module.enabled ? 'check' : 'close',
      radio: true,
      checked: module.code === moduleCode,
      title: module.enabled ? module.description : `${module.description} (отключён)`,
      onclick: () => openModule(module.code)
    });

    const enabled = moduleItems.filter((item) => item.enabled).map(toItem);
    const disabled = moduleItems.filter((item) => !item.enabled).map(toItem);

    if (disabled.length === 0) {
      return enabled;
    }

    disabled[0] = { ...disabled[0], separator: true };

    return [...enabled, ...disabled];
  });

  const pageBadgeId = $derived(settingsBadgeId('modules', moduleCode));

  onMount(() => {
    void loadModuleItems();
  });

  // Невалидный код модуля в URL заменяем на первый доступный.
  $effect(() => {
    if (!router.current.path.startsWith('/settings/modules/')) {
      return;
    }

    if (modulesLoading || moduleItems.length === 0) {
      return;
    }

    if (moduleItems.some((module) => module.code === settingsRoute.sub)) {
      return;
    }

    router.navigate(`/settings/modules/${encodeURIComponent(moduleItems[0].code)}`, true);
  });

  async function loadModuleItems(force = false): Promise<void> {
    if (modulesLoading) {
      return;
    }

    if (!force && moduleItems.length > 0) {
      return;
    }

    modulesLoading = true;
    modulesError = '';

    try {
      const data = await listModules();
      moduleItems = data.modules;
      roleItems = data.roles;
    } catch (cause) {
      modulesError = cause instanceof ApiError ? cause.message : 'Не удалось загрузить модули';
    } finally {
      modulesLoading = false;
    }
  }

  function openModule(code: string): void {
    router.navigate(`/settings/modules/${encodeURIComponent(code)}`);
  }

  function toggleModule(code: string): void {
    const target = moduleItems.find((item) => item.code === code);

    if (!target) {
      return;
    }

    // «Склады» отключить нельзя: от них зависит учёт остатков.
    if (target.code === 'warehouses') {
      return;
    }

    moduleItems = moduleItems.map((item) =>
      item.code === code ? { ...item, enabled: !item.enabled } : item
    );
  }

  async function onModulesSaved(): Promise<void> {
    void loadModuleItems(true);
    void appSettings.load();
  }
</script>

<SettingsShell
  title={activeModule?.title ?? 'Модули'}
  description={activeModule?.description}
  actionsLabel="Действия раздела"
>
  {#snippet actions()}
    {#if moduleItems.length > 0}
      <div class="page-menu">
        <ToolbarMenu
          label="Выбор модуля"
          triggerLabel="Модули"
          triggerIcon="types"
          items={moduleMenuItems}
          menuAlign="end"
        />
      </div>
    {/if}
  {/snippet}

  {#snippet meta()}
    {#if moduleItems.length > 0}
      <div class="module-meta">
        <span class="module-meta-state" class:on={activeModule?.enabled}>
          {activeModule?.enabled ? 'Модуль включён' : 'Модуль отключён'}
        </span>
        {#if activeModule?.code === 'warehouses'}
          <span class="module-meta-note">Обязательный модуль</span>
        {:else if canManageTech}
          <button
            type="button"
            class="module-meta-toggle"
            onclick={() => activeModule && toggleModule(activeModule.code)}
          >
            {activeModule?.enabled ? 'Отключить' : 'Включить'}
          </button>
        {/if}
      </div>
    {/if}
  {/snippet}

  {#snippet children()}
    {#if modulesError}
      <div class="alert" role="alert">{modulesError}</div>
    {/if}

    {#if modulesLoading && moduleItems.length === 0}
      <div class="center"><LogoLoader size={30} label="Загружаем данные…" /></div>
    {:else if moduleCode}
      {#key moduleCode}
        <ModuleSettings
          module={activeModule!}
          modules={moduleItems}
          roles={roleItems}
          canManage={canManageTech}
          demo={appSettings.demoMode}
          onsaved={onModulesSaved}
        />
      {/key}
    {:else}
      <div class="card">
        <p class="hint">Нет доступных модулей.</p>
      </div>
    {/if}
  {/snippet}
</SettingsShell>

<style>
  .page-menu {
    display: inline-flex;
    min-width: 0;
  }

  @media (max-width: 480px) {
    .page-menu :global(.trigger-label) {
      display: none;
    }
  }

  .module-meta {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--space-2);
    font-size: var(--font-sm);
  }

  .module-meta-state {
    padding: 2px 10px;
    border-radius: 999px;
    background: var(--fill-tertiary);
    color: var(--text-description);
    font-size: 12px;
    font-weight: 500;
  }

  .module-meta-state.on {
    background: var(--success-bg);
    color: var(--success-text);
  }

  .module-meta-note {
    color: var(--muted);
    font-size: 12px;
  }

  .module-meta-toggle {
    padding: 0;
    border: 0;
    background: transparent;
    color: var(--primary);
    font: inherit;
    font-size: 12px;
    cursor: pointer;
    text-decoration: underline;
    text-underline-offset: 2px;
  }

  .center {
    display: grid;
    place-items: center;
    padding: var(--space-6);
  }
</style>