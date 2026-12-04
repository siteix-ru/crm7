<script lang="ts">
  import { onMount } from 'svelte';
  import { ApiError } from '../../lib/api/client';
  import { listLegalDocuments, type LegalDocument } from '../../lib/api/legal';
  import { auth } from '../../lib/stores/auth.svelte';
  import { router } from '../../lib/router.svelte';
  import { settingsBadgeId } from '../../lib/dev/page-badges';
  import SettingsShell from '../../lib/components/settings/SettingsShell.svelte';
  import LegalDocumentsEditor from '../../lib/components/settings/LegalDocumentsEditor.svelte';
  import ToolbarMenu from '../../lib/components/layout/ToolbarMenu.svelte';
  import Button from '../../lib/components/ui/Button.svelte';
  import Icon from '../../lib/components/ui/Icon.svelte';
  import LogoLoader from '../../lib/components/ui/LogoLoader.svelte';

  let docs = $state<LegalDocument[]>([]);
  let selectedDoc = $state<LegalDocument | null>(null);
  let loading = $state(true);
  let loadError = $state('');

  const canManageSettings = $derived(auth.can('settings.manage'));

  const routeSub = $derived.by(() => {
    const parts = router.current.path.split('/').filter(Boolean);
    return parts[2] ? decodeURIComponent(parts[2]) : '';
  });

  const pageBadgeId = $derived(settingsBadgeId('docs', selectedDoc?.code ?? routeSub));
  const description = $derived(
    selectedDoc ? `${selectedDoc.title} · код ${selectedDoc.code}` : 'Редактор юридических документов'
  );

  const docMenuItems = $derived(
    docs.map((document) => ({
      id: document.code,
      label: document.title,
      icon: 'requests',
      radio: true,
      checked: document.code === selectedDoc?.code,
      onclick: () => router.navigate(`/settings/docs/${encodeURIComponent(document.code)}`)
    }))
  );

  onMount(() => {
    if (canManageSettings) {
      void loadDocs();
    }
  });

  $effect(() => {
    if (docs.length > 0) {
      selectByCode(routeSub || docs[0].code);
    }
  });

  async function loadDocs(): Promise<void> {
    if (!canManageSettings) {
      loading = false;
      return;
    }

    loading = true;
    loadError = '';

    try {
      const result = await listLegalDocuments();
      docs = result.items;
      selectByCode(routeSub || docs[0]?.code || '');
    } catch (cause) {
      loadError = cause instanceof ApiError ? cause.message : 'Не удалось загрузить документы';
    } finally {
      loading = false;
    }
  }

  function selectByCode(code: string): void {
    selectedDoc = docs.find((item) => item.code === code) ?? docs[0] ?? null;
  }

  function handleSaved(result: { items: LegalDocument[]; value: LegalDocument | null }): void {
    docs = result.items;
    selectedDoc = result.value;
  }
</script>

<SettingsShell title="Документы" {description} actionsLabel="Документы">
  {#snippet meta()}
    {#if selectedDoc}
      <span class="chip">Документ {docs.indexOf(selectedDoc) + 1} из {docs.length}</span>
    {/if}
  {/snippet}

  {#snippet actions()}
    {#if canManageSettings && docs.length > 1}
      <div class="page-menu">
        <ToolbarMenu
          label="Выбор документа"
          triggerLabel={selectedDoc?.title ?? 'Документы'}
          triggerIcon="requests"
          items={docMenuItems}
          menuAlign="end"
        />
      </div>
    {/if}
  {/snippet}

  {#snippet children()}
    {#if !canManageSettings}
      <div class="card empty">
        <span class="empty-icon"><Icon name="key" size={24} /></span>
        <h2>Нет доступа</h2>
        <p class="hint">Для редактирования документов требуется право <code>settings.manage</code>.</p>
      </div>
    {:else if loading}
      <div class="center"><LogoLoader size={30} label="Загружаем документы…" /></div>
    {:else if loadError}
      <div class="alert" role="alert">
        <Icon name="close-circle" size={18} />
        <span>{loadError}</span>
        <Button size="sm" variant="text" onclick={() => void loadDocs()}>Повторить</Button>
      </div>
    {:else if selectedDoc}
      <LegalDocumentsEditor items={docs} value={selectedDoc} onSaved={handleSaved} />
    {:else}
      <div class="card empty">
        <span class="empty-icon"><Icon name="requests" size={24} /></span>
        <h2>Документы не найдены</h2>
        <p class="hint">Не удалось загрузить список юридических документов.</p>
        <Button onclick={() => void loadDocs()}>
          <Icon name="refresh" size={16} />
          Повторить
        </Button>
      </div>
    {/if}
  {/snippet}
</SettingsShell>

<style>
  h2 {
    margin: 0;
    font-size: 16px;
    font-weight: 600;
  }

  .hint {
    margin: 0;
    color: var(--text-description);
    font-size: 12px;
    line-height: 1.5;
  }

  .chip {
    display: inline-flex;
    align-items: center;
    min-height: 24px;
    padding: 2px 10px;
    border-radius: var(--radius-pill);
    background: var(--fill-tertiary);
    color: var(--text-description);
    font-size: 12px;
    white-space: nowrap;
  }

  .center {
    display: grid;
    place-items: center;
    padding: var(--space-6);
  }

  .alert {
    display: flex;
    align-items: center;
    gap: var(--space-3);
    padding: 10px 12px;
    border: 1px solid var(--error-border);
    border-radius: var(--radius-sm);
    background: var(--error-bg);
    color: var(--error-text);
    font-size: 13px;
  }

  .alert span {
    flex: 1 1 auto;
  }

  .empty {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: var(--space-3);
    padding: var(--space-6) var(--space-5);
    text-align: center;
  }

  .empty-icon {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 44px;
    height: 44px;
    border-radius: var(--radius-pill);
    background: var(--primary-bg);
    color: var(--primary);
  }

  @media (max-width: 480px) {
    .page-menu :global(.trigger-label) {
      display: none;
    }
  }
</style>
