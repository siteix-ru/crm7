<script lang="ts">
  import { onMount } from 'svelte';
  import { ApiError } from '../lib/api/client';
  import { Sequence } from '../lib/async-sequence';
  import {
    listModules,
    saveModules,
    type ModuleItem,
    type ModuleRole,
  } from '../lib/api/admin';
  import { listLegalDocuments, saveLegalDocument, type LegalDocument } from '../lib/api/legal';
  import { auth } from '../lib/stores/auth.svelte';
  import { appSettings } from '../lib/stores/app-settings.svelte';
  import { router } from '../lib/router.svelte';
  import Button from '../lib/components/ui/Button.svelte';
  import Icon from '../lib/components/ui/Icon.svelte';
  import PageToolbar from '../lib/components/layout/PageToolbar.svelte';
  import Spinner from '../lib/components/ui/Spinner.svelte';
  import ModuleSettings from '../lib/components/settings/ModuleSettings.svelte';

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


  let docs = $state<LegalDocument[]>([]);  let docCode = $state('');
  let docTitle = $state('');
  let docBody = $state('');
  let docBusy = $state(false);
  let docNotice = $state('');

  let error = $state('');
  let docsError = $state('');

  const modulesSequence = new Sequence();
  const docsSequence = new Sequence();

  let modules = $state<ModuleItem[]>([]);
  let moduleRoles = $state<ModuleRole[]>([]);
  let modulesBaseline = $state('');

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
  const moduleRoleOptions = $derived(
    moduleRoles.map((role) => ({ value: String(role.level), label: role.title }))
  );
  let modulesLoading = $state(false);
  let modulesNotice = $state('');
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


  function selectDoc(document: LegalDocument): void {
    docCode = document.code;
    docTitle = document.title;
    docBody = document.body;
    docNotice = '';
  }

  const docPlaceholders = $derived([...new Set(docBody.match(/\[[^\]]+\]/g) ?? [])]);

  async function saveDoc(): Promise<void> {
    docBusy = true;
    docNotice = '';
    error = '';

    try {
      const result = await saveLegalDocument(docCode, docTitle, docBody);
      docs = result.items;
      docNotice = 'Документ сохранён';
    } catch (cause) {
      error = cause instanceof ApiError ? cause.message : 'Не удалось сохранить документ';
    } finally {
      docBusy = false;
    }
  }

  async function openTab(next: 'modules' | 'docs'): Promise<void> {
    tab = next;

    if (next === 'modules' && modules.length === 0) {
      await loadModules();
    }

    if (next === 'docs' && docs.length === 0) {
      const token = docsSequence.next();

      docsError = '';

      try {
        const result = await listLegalDocuments();

        if (!docsSequence.isCurrent(token)) {
          return;
        }

        docs = result.items;

        if (docs.length > 0) {
          selectDoc(docs[0]);
        }
      } catch {
        if (docsSequence.isCurrent(token)) {
          docsError = 'Не удалось загрузить документы';
        }
      }
    }

  }

  async function loadModules(): Promise<void> {
    const token = modulesSequence.next();

    modulesLoading = true;
    modulesError = '';
    modulesNotice = '';
    

    try {
      const data = await listModules();

      if (!modulesSequence.isCurrent(token)) {
        return;
      }

      modules = data.modules;
      moduleRoles = data.roles;
      modulesBaseline = JSON.stringify(data.modules);
      onmoduleschange?.(data.modules);
    } catch (cause) {
      if (modulesSequence.isCurrent(token)) {
        modulesError = cause instanceof ApiError ? cause.message : 'Не удалось загрузить модули';
      }
    } finally {
      modulesLoading = false;
    }
  }

  function onModuleEnabledChange(code: string, enabled: boolean): void {
    modules = modules.map((module) =>
      module.code === code ? { ...module, enabled } : module
    );
    modulesBaseline = JSON.stringify(modules);
    
    onmoduleschange?.(modules);
  }

  function onModuleSaved(next: ModuleItem[]): void {
    // Приходит полный список модулей после POST /admin/modules.
    modules = next;
    modulesBaseline = JSON.stringify(next);
    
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

  {#if error}<div class="alert">{error}</div>{/if}
  {#if docsError}<div class="alert">{docsError}</div>{/if}

  {#if tab === 'modules'}
    {#if modulesError}<div class="alert">{modulesError}</div>{/if}
    {#if modulesNotice}<div class="notice">{modulesNotice}</div>{/if}

    {#if modulesLoading}
      <div class="center"><Spinner /></div>
    {:else}
      <div class="module-page" class:embedded>
        {#each visibleModules as module (module.code)}
          <ModuleSettings
            {module}
            roles={moduleRoles}
            canManage={canManageRoles}
            demo={appSettings.demoMode}
            onenabledchange={(enabled) => onModuleEnabledChange(module.code, enabled)}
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
    <div class="docs">
      <div class="doc-tabs tab-scroll">
        {#each docs as document (document.code)}
          <button
            type="button"
            class:active={document.code === docCode}
            onclick={() => selectDoc(document)}
          >
            {document.title}
          </button>
        {/each}
      </div>

      {#if docCode}
        <div class="card form">
          <label><span>Заголовок</span><input bind:value={docTitle} /></label>
          <label>
            <span>Текст документа (редактируется администратором)</span>
            <textarea bind:value={docBody} rows="18"></textarea>
          </label>
          {#if docPlaceholders.length > 0}
            <div class="alert">
              В документе остались незаполненные реквизиты:
              {docPlaceholders.join(', ')}. Замените их данными оператора — для 152-ФЗ политика
              должна содержать наименование, адрес и контакты.
            </div>
          {/if}
          {#if docNotice}<div class="notice">{docNotice}</div>{/if}
          <div class="actions">
            <Button loading={docBusy} onclick={() => void saveDoc()}>Сохранить</Button>
            <Button variant="ghost" onclick={() => router.navigate(`/legal/${docCode}`)}>Открыть страницу</Button>
          </div>
        </div>
      {/if}
    </div>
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




  .card {
    padding: var(--space-4);
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
    box-shadow: var(--shadow-sm);
  }

  .form {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
  }


  label {
    display: flex;
    flex-direction: column;
    gap: 4px;
    font-size: 13px;
    color: var(--muted);
  }

  label input,
  label select,
  label textarea {
    padding: 8px 10px;
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    font: inherit;
    background: var(--surface);
    color: var(--text);
    transition: border-color 0.15s ease, box-shadow 0.15s ease;
  }

  label input:focus,
  label select:focus,
  label textarea:focus {
    outline: none;
    border-color: var(--primary);
    box-shadow: 0 0 0 2px var(--focus-ring);
  }

  label textarea {
    resize: vertical;
    line-height: 1.5;
  }


  .docs {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
  }

  .doc-tabs {
    display: flex;
    gap: var(--space-2);
    flex-wrap: wrap;
  }

  .doc-tabs button {
    padding: 7px 16px;
    border: 1px solid var(--border);
    border-radius: 999px;
    background: var(--surface);
    color: var(--muted);
    cursor: pointer;
    font: inherit;
    font-size: 13px;
  }

  .doc-tabs button.active {
    border-color: var(--primary);
    color: var(--primary);
    font-weight: 500;
  }

  .actions {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-2);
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

  .notice {
    padding: 8px 12px;
    border-radius: var(--radius-sm);
    background: var(--success-bg);
    color: var(--success-text);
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
