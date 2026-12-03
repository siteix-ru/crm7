<script lang="ts">
  import { onMount } from 'svelte';
  import { ApiError } from '../../api/client';
  import { listLegalDocuments, saveLegalDocument, type LegalDocument } from '../../api/legal';
  import Button from '../ui/Button.svelte';
  import Icon from '../ui/Icon.svelte';
  import ToolbarMenu from '../layout/ToolbarMenu.svelte';
  import { router } from '../../router.svelte';

  let docs = $state<LegalDocument[]>([]);
  let docCode = $state('');
  let docTitle = $state('');
  let docBody = $state('');
  let docBusy = $state(false);
  let docNotice = $state('');
  let docsError = $state('');
  let loading = $state(true);

  const docPlaceholders = $derived([...new Set(docBody.match(/\[[^\]]+\]/g) ?? [])]);

  async function loadDocs(): Promise<void> {
    loading = true;
    docsError = '';
    try {
      const result = await listLegalDocuments();
      docs = result.items;
      if (docs.length > 0) {
        selectDoc(docs[0]);
      }
    } catch (cause) {
      docsError = cause instanceof ApiError ? cause.message : 'Не удалось загрузить документы';
    } finally {
      loading = false;
    }
  }

  onMount(() => {
    void loadDocs();
  });

  function selectDoc(document: LegalDocument): void {
    docCode = document.code;
    docTitle = document.title;
    docBody = document.body;
    docNotice = '';
  }

  async function saveDoc(): Promise<void> {
    docBusy = true;
    docNotice = '';
    try {
      const result = await saveLegalDocument(docCode, docTitle, docBody);
      docs = result.items;
      docNotice = 'Документ сохранён';
    } catch (cause) {
      docNotice = cause instanceof ApiError ? cause.message : 'Не удалось сохранить документ';
    } finally {
      docBusy = false;
    }
  }

  const docMenuItems = $derived(
    docs.map((document) => ({
      id: document.code,
      label: document.title,
      icon: 'requests',
      radio: true,
      checked: document.code === docCode,
      onclick: () => selectDoc(document)
    }))
  );
</script>

{#if loading}
  <div class="center"><span class="spinner"></span></div>
{:else if docsError}
  <div class="alert" role="alert">{docsError}</div>
{:else}
  <div class="doc-menu">
    <ToolbarMenu
      label="Выбор документа"
      triggerLabel={docs.find((d) => d.code === docCode)?.title ?? 'Документ'}
      triggerIcon="requests"
      items={docMenuItems}
      menuAlign="end"
    />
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
{/if}

<style>
  .doc-menu {
    display: flex;
    justify-content: flex-end;
  }

  @media (max-width: 480px) {
    .doc-menu :global(.trigger-label) {
      display: none;
    }
  }

  .center {
    display: grid;
    place-items: center;
    padding: var(--space-6);
  }

  .spinner {
    width: 24px;
    height: 24px;
    border: 2px solid var(--border);
    border-top-color: var(--primary);
    border-radius: 50%;
    animation: spin 0.8s linear infinite;
  }

  @keyframes spin {
    to { transform: rotate(360deg); }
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
  label textarea:focus {
    outline: none;
    border-color: var(--primary);
    box-shadow: 0 0 0 2px var(--focus-ring);
  }

  label textarea {
    resize: vertical;
    line-height: 1.5;
  }

  .actions {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-2);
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
</style>