<script lang="ts">
  import { onMount } from 'svelte';
  import { ApiError } from '../../api/client';
  import { listLegalDocuments, saveLegalDocument, type LegalDocument } from '../../api/legal';
  import { formatDateTime } from '../../format';
  import Button from '../ui/Button.svelte';
  import Icon from '../ui/Icon.svelte';
  import ToolbarMenu from '../layout/ToolbarMenu.svelte';
  import { router } from '../../router.svelte';

  interface Props {
    /** Внешний список документов: редактор не загружает его сам и не показывает селектор. */
    items?: LegalDocument[];
    /** Выбранный документ во внешнем режиме. */
    value?: LegalDocument | null;
    /** Сообщить родителю об updated списке после сохранения. */
    onSaved?: (result: { items: LegalDocument[]; value: LegalDocument | null }) => void;
  }

  let { items, value, onSaved }: Props = $props();

  const external = $derived(items !== undefined);

  let docs = $state<LegalDocument[]>([]);
  let docCode = $state('');
  let docTitle = $state('');
  let docBody = $state('');
  let savedTitle = $state('');
  let savedBody = $state('');
  let docBusy = $state(false);
  let docNotice = $state('');
  let docsError = $state('');
  let loading = $state(true);

  const allDocs = $derived(external ? (items ?? []) : docs);
  const currentDoc = $derived(allDocs.find((item) => item.code === docCode) ?? null);
  const docPlaceholders = $derived([...new Set(docBody.match(/\[[^\]]+\]/g) ?? [])]);
  const isDirty = $derived(docTitle !== savedTitle || docBody !== savedBody);

  onMount(() => {
    if (!external) {
      void loadDocs();
    }
  });

  $effect(() => {
    if (
      external &&
      value &&
      (value.code !== docCode || value.title !== savedTitle || value.body !== savedBody)
    ) {
      applyDoc(value);
    }
  });

  async function loadDocs(): Promise<void> {
    loading = true;
    docsError = '';
    try {
      const result = await listLegalDocuments();
      docs = result.items;
      if (docs.length > 0) {
        applyDoc(docs[0]);
      }
    } catch (cause) {
      docsError = cause instanceof ApiError ? cause.message : 'Не удалось загрузить документы';
    } finally {
      loading = false;
    }
  }

  function applyDoc(document: LegalDocument): void {
    docCode = document.code;
    docTitle = document.title;
    docBody = document.body;
    savedTitle = document.title;
    savedBody = document.body;
    docNotice = '';
  }

  async function saveDoc(): Promise<void> {
    if (!docCode || docBusy) {
      return;
    }

    docBusy = true;
    docNotice = '';

    try {
      const result = await saveLegalDocument(docCode, docTitle, docBody);
      const updated =
        result.items.find((item) => item.code === docCode) ??
        ({ code: docCode, title: docTitle, body: docBody, updated_at: '' } as LegalDocument);

      if (external) {
        onSaved?.({ items: result.items, value: updated });
        savedTitle = docTitle;
        savedBody = docBody;
      } else {
        docs = result.items;
        applyDoc(updated);
      }
      docNotice = 'Документ сохранён';
    } catch (cause) {
      docNotice = cause instanceof ApiError ? cause.message : 'Не удалось сохранить документ';
    } finally {
      docBusy = false;
    }
  }

  const docMenuItems = $derived(
    allDocs.map((document) => ({
      id: document.code,
      label: document.title,
      icon: 'requests',
      radio: true,
      checked: document.code === docCode,
      onclick: () => applyDoc(document)
    }))
  );
</script>

{#if !external && loading}
  <div class="center"><span class="spinner"></span></div>
{:else if !external && docsError}
  <div class="alert" role="alert">{docsError}</div>
{:else if docCode}
  {#if !external}
    <div class="doc-menu">
      <ToolbarMenu
        label="Выбор документа"
        triggerLabel={allDocs.find((item) => item.code === docCode)?.title ?? 'Документ'}
        triggerIcon="requests"
        items={docMenuItems}
        menuAlign="end"
      />
    </div>
  {/if}

  <div class="card form">
    <div class="card-head">
      <div class="title">
        <span class="icon"><Icon name="requests" size={20} /></span>
        <div>
          <h2>{docTitle || 'Документ'}</h2>
          <p class="hint">
            Код <span class="mono">{docCode}</span>
            {#if currentDoc?.updated_at}
              · обновлён {formatDateTime(currentDoc.updated_at)}
            {/if}
          </p>
        </div>
      </div>
      <div class="chips">
        {#if isDirty}
          <span class="chip warn">Несохранённые изменения</span>
        {/if}
        {#if docPlaceholders.length > 0}
          <span class="chip error">Есть реквизиты</span>
        {/if}
      </div>
    </div>

    <label class="field">
      <span>Заголовок</span>
      <input bind:value={docTitle} />
    </label>

    <label class="field">
      <span>Текст документа (редактируется администратором)</span>
      <textarea bind:value={docBody} rows="18"></textarea>
    </label>

    {#if docPlaceholders.length > 0}
      <div class="callout warn">
        <Icon name="info" size={18} />
        <div>
          <strong>В тексте остались незаполненные реквизиты.</strong>
          <p class="hint">
            {docPlaceholders.join(', ')}. Замените их данными оператора — для 152-ФЗ политика
            должна содержать наименование, адрес и контакты.
          </p>
        </div>
      </div>
    {/if}

    {#if docNotice}
      <div class="notice" role="status" aria-live="polite">
        <Icon name="check-circle" size={18} />
        <span>{docNotice}</span>
      </div>
    {/if}

    <div class="actions">
      <Button loading={docBusy} disabled={!isDirty} onclick={() => void saveDoc()}>
        <Icon name="check" size={16} />
        Сохранить
      </Button>
      <Button variant="ghost" onclick={() => router.navigate(`/legal/${docCode}`)}>
        <Icon name="arrow-right" size={16} />
        Открыть страницу
      </Button>
    </div>
  </div>
{:else if !external}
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

  .mono {
    font-family: var(--font-mono);
    font-size: 12px;
  }

  .doc-menu {
    display: flex;
    justify-content: flex-end;
    margin-bottom: var(--space-4);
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
    to {
      transform: rotate(360deg);
    }
  }

  .form {
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
  }

  .card-head {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: var(--space-4);
    padding-bottom: var(--space-4);
    border-bottom: 1px solid var(--border);
  }

  .title {
    display: flex;
    align-items: flex-start;
    gap: var(--space-3);
    min-width: 0;
  }

  .icon {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    flex: 0 0 auto;
    width: 36px;
    height: 36px;
    border-radius: var(--radius-sm);
    background: var(--primary-bg);
    color: var(--primary);
  }

  .chips {
    display: flex;
    flex-wrap: wrap;
    justify-content: flex-end;
    gap: var(--space-2);
  }

  .chip {
    display: inline-flex;
    align-items: center;
    min-height: 24px;
    padding: 2px 10px;
    border-radius: var(--radius-pill);
    font-size: 12px;
    font-weight: 500;
    white-space: nowrap;
  }

  .chip.warn {
    background: var(--warning-bg);
    color: var(--warning-text);
  }

  .chip.error {
    background: var(--error-bg);
    color: var(--error-text);
  }

  .field {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    font-size: 13px;
    color: var(--text-description);
  }

  .field input,
  .field textarea {
    width: 100%;
    padding: 10px 12px;
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    font: inherit;
    background: var(--surface);
    color: var(--text);
    transition:
      border-color 0.15s ease,
      box-shadow 0.15s ease;
  }

  .field input:focus,
  .field textarea:focus {
    outline: none;
    border-color: var(--primary);
    box-shadow: 0 0 0 2px var(--focus-ring);
  }

  .field textarea {
    min-height: 320px;
    resize: vertical;
    line-height: 1.6;
  }

  .callout {
    display: flex;
    align-items: flex-start;
    gap: var(--space-3);
    padding: var(--space-3);
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
  }

  .callout.warn {
    border-color: var(--warning-bg);
    background: var(--warning-bg);
    color: var(--warning-text);
  }

  .callout > div {
    min-width: 0;
  }

  .callout .hint {
    margin-top: 4px;
    color: inherit;
  }

  .notice {
    display: flex;
    align-items: center;
    gap: var(--space-3);
    padding: 10px 12px;
    border: 1px solid var(--success-border);
    border-radius: var(--radius-sm);
    background: var(--success-bg);
    color: var(--success-text);
    font-size: 13px;
  }

  .alert {
    padding: 10px 12px;
    border: 1px solid var(--error-border);
    border-radius: var(--radius-sm);
    background: var(--error-bg);
    color: var(--error-text);
    font-size: 13px;
  }

  .actions {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-3);
    padding-top: var(--space-4);
    border-top: 1px solid var(--border);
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

  @media (max-width: 720px) {
    .card-head {
      flex-direction: column;
      align-items: flex-start;
    }

    .chips {
      justify-content: flex-start;
    }

    .actions :global(button) {
      width: 100%;
    }
  }
</style>
