<script lang="ts">
  import { onMount } from 'svelte';
  import { ApiError } from '../lib/api/client';
  import { Sequence } from '../lib/async-sequence';
  import { listModules, type ModuleItem, type ModuleRole } from '../lib/api/admin';
  import { auth } from '../lib/stores/auth.svelte';
  import { appSettings } from '../lib/stores/app-settings.svelte';
  import PageToolbar from '../lib/components/layout/PageToolbar.svelte';
  import Spinner from '../lib/components/ui/Spinner.svelte';
  import ModuleSettings from '../lib/components/settings/ModuleSettings.svelte';
  import LegalDocumentsEditor from '../lib/components/settings/LegalDocumentsEditor.svelte';

  type AdminSection = 'modules' | 'docs';

  let {
    section = null,
    onsaved,
    moduleCode = null,
    onmoduleschange
  }: {
    section?: AdminSection | null;
    onsaved?: () => void;
    moduleCode?: string | null;
    onmoduleschange?: (modules: ModuleItem[]) => void;
  } = $props();

  const embedded = $derived(section !== null);

  let tab = $state<'modules' | 'docs'>('modules');

  $effect(() => {
    if (section !== null && tab !== section) {
      tab = section;
    }
  });

  const modulesSequence = new Sequence();

  let modules = $state<ModuleItem[]>([]);
  let moduleRoles = $state<ModuleRole[]>([]);

  const moduleOrder = [
    'requests',
    'clients',
    'manager_assign',
    'staff',
    'substitutions',
    'registration',
    'chat',
    'notifications',
    'mail',
    'stock_edit',
    'warehouses',
    'reports'
  ];

  const sortedModules = $derived(
    [...modules].sort((a, b) => {
      const ai = moduleOrder.indexOf(a.code);
      const bi = moduleOrder.indexOf(b.code);

      return (ai === -1 ? moduleOrder.length : ai) - (bi === -1 ? moduleOrder.length : bi);
    })
  );
  const visibleModules = $derived(
    moduleCode === null
      ? sortedModules
      : sortedModules.filter((module) => module.code === moduleCode)
  );
  let modulesLoading = $state(false);
  let modulesError = $state('');

  const canManageRoles = $derived(auth.can('roles.manage'));

  onMount(() => {
    if (section !== null) {
      void openTab(section);

      return;
    }

    if (canManageRoles) {
      tab = 'modules';
      void loadModules();
    }
  });

  async function openTab(next: 'modules' | 'docs'): Promise<void> {
    tab = next;

    if (next === 'modules' && modules.length === 0) {
      await loadModules();
    }
  }

  async function loadModules(): Promise<void> {
    const token = modulesSequence.next();

    modulesLoading = true;
    modulesError = '';

    try {
      const data = await listModules();

      if (!modulesSequence.isCurrent(token)) {
        return;
      }

      modules = data.modules;
      moduleRoles = data.roles;
      onmoduleschange?.(data.modules);
    } catch (cause) {
      if (modulesSequence.isCurrent(token)) {
        modulesError = cause instanceof ApiError ? cause.message : 'Не удалось загрузить модули';
      }
    } finally {
      modulesLoading = false;
    }
  }

  function onModuleSaved(next: ModuleItem[]): void {
    // Приходит полный список модулей после POST /admin/modules.
    modules = next;
    onmoduleschange?.(next);
    void appSettings.load();
    onsaved?.();
  }
</script>

<svelte:element this={embedded ? 'div' : 'section'} class="page">
  {#if !embedded}
    <PageToolbar title="Администрирование" />

    <div class="tabs tab-scroll">
      {#if canManageRoles}
        <button type="button" class:active={tab === 'modules'} onclick={() => void openTab('modules')}>Модули</button>
      {/if}
      {#if auth.can('settings.manage')}
        <button type="button" class:active={tab === 'docs'} onclick={() => void openTab('docs')}>Документы</button>
      {/if}
    </div>
  {/if}

  {#if tab === 'modules'}
    {#if modulesError}<div class="alert">{modulesError}</div>{/if}

    {#if modulesLoading}
      <div class="center"><Spinner /></div>
    {:else}
      <div class="module-page" class:embedded>
        {#each visibleModules as module (module.code)}
          <ModuleSettings
            {module}
            modules={modules}
            roles={moduleRoles}
            canManage={canManageRoles}
            demo={appSettings.demoMode}
            onsaved={(next) => onModuleSaved(next)}
          />
        {/each}

        {#if visibleModules.length === 0}
          <p class="hint">Модуль не найден</p>
        {/if}
      </div>

      {#if !canManageRoles}
        <p class="hint">Изменять доступ к модулям могут только администраторы.</p>
      {:else if appSettings.demoMode}
        <p class="hint">В демо-режиме настройки модулей доступны только для просмотра.</p>
      {/if}
    {/if}
  {/if}

  {#if tab === 'docs'}
    <LegalDocumentsEditor />
  {/if}

</svelte:element>

<style>
  .page {
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
  }

  .tabs {
    display: flex;
    gap: var(--space-2);
    flex-wrap: wrap;
  }

  .tabs button {
    padding: 7px 16px;
    border: 1px solid var(--border);
    border-radius: 999px;
    background: var(--surface);
    color: var(--muted);
    cursor: pointer;
    font: inherit;
    font-size: 13px;
  }

  .tabs button.active {
    border-color: var(--primary);
    color: var(--primary);
    font-weight: 500;
  }

  .hint {
    margin: 0;
    color: var(--muted);
    font-size: 13px;
  }


  .alert {
    padding: 8px 12px;
    border-radius: var(--radius-sm);
    background: var(--danger-bg);
    color: var(--danger);
    font-size: 13px;
  }

  .center {
    display: grid;
    place-items: center;
    padding: var(--space-6);
  }

  .module-page {
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
  }

</style>
