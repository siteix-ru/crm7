<script lang="ts">
  import { onMount } from 'svelte';
  import { ApiError } from '../lib/api/client';
  import { getSystemSettings, saveSystemSettings } from '../lib/api/admin';
  import { appSettings } from '../lib/stores/app-settings.svelte';
  import { auth } from '../lib/stores/auth.svelte';
  import Button from '../lib/components/ui/Button.svelte';
  import Icon from '../lib/components/ui/Icon.svelte';
  import Input from '../lib/components/ui/Input.svelte';
  import PageBadge from '../lib/components/dev/PageBadge.svelte';
  import PageToolbar from '../lib/components/layout/PageToolbar.svelte';
  import ToolbarMenu from '../lib/components/layout/ToolbarMenu.svelte';

  let appTitle = $state('CRM7');
  let appDescription = $state('');
  let organization = $state('');
  let legalAddress = $state('');
  let requisites = $state('');
  let contactEmail = $state('');
  let contactPhone = $state('');
  let responsible = $state('');

  let loading = $state(true);
  let saving = $state(false);
  let error = $state('');
  let notice = $state('');

  onMount(() => {
    void load();
  });

  async function load(): Promise<void> {
    loading = true;
    error = '';

    try {
      const data = await getSystemSettings();
      appTitle = data.app_title;
      appDescription = data.app_description;
      organization = data.organization;
      legalAddress = data.legal_address;
      requisites = data.requisites;
      contactEmail = data.contact_email;
      contactPhone = data.contact_phone;
      responsible = data.responsible;
    } catch (cause) {
      error = cause instanceof ApiError ? cause.message : 'Не удалось загрузить настройки';
    } finally {
      loading = false;
    }
  }

  async function save(): Promise<void> {
    saving = true;
    error = '';
    notice = '';

    try {
      const data = await saveSystemSettings({
        app_title: appTitle,
        app_description: appDescription,
        organization,
        legal_address: legalAddress,
        requisites,
        contact_email: contactEmail,
        contact_phone: contactPhone,
        responsible
      });
      appTitle = data.app_title;
      appDescription = data.app_description;
      organization = data.organization;
      legalAddress = data.legal_address;
      requisites = data.requisites;
      contactEmail = data.contact_email;
      contactPhone = data.contact_phone;
      responsible = data.responsible;
      await appSettings.load();
      notice = 'Изменения сохранены';
    } catch (cause) {
      error = cause instanceof ApiError ? cause.message : 'Не удалось сохранить настройки';
    } finally {
      saving = false;
    }
  }
</script>

<section class="page page-wide">
  <PageToolbar
    title="Настройки организации"
    description="Название CRM и реквизиты, которые подставляются в документы и интерфейс."
    actionsLabel="Действия с настройками организации"
  >
    {#snippet actions()}
      <ToolbarMenu
        label="Действия с настройками организации"
        items={[{ id: 'save', label: 'Сохранить', icon: 'check', onclick: () => void save() }]}
      />
    {/snippet}
  </PageToolbar>

  <div class="sr-only" role="status" aria-live="polite">{notice}</div>

  {#if error}
    <div class="alert" role="alert">
      <Icon name="close-circle" size={16} />
      <span>{error}</span>
    </div>
  {/if}

  {#if loading}
    <div class="loading">Загрузка настроек…</div>
  {:else}
    <div class="card">
      <h2>Брендинг и реквизиты</h2>

      <h3>Оформление</h3>
      <div class="grid">
        <Input label="Название CRM (в шапке и на входе)" bind:value={appTitle} placeholder="CRM7" />
      </div>

      <label class="field">
        <span class="label">Описание системы (подсказка при наведении на логотип и название)</span>
        <textarea
          bind:value={appDescription}
          rows="3"
          maxlength="300"
          placeholder="Кратко о системе и её назначении"
        ></textarea>
      </label>

      <h3>Реквизиты для документов</h3>
      <div class="grid">
        <Input
          label="Наименование или ФИО"
          bind:value={organization}
          placeholder="Название юрлица, ИП или ФИО физлица"
        />
        <Input label="E-mail" type="email" bind:value={contactEmail} />
        <Input label="Телефон" type="tel" bind:value={contactPhone} />
        <Input label="Реквизиты (ИНН, ОГРН и др.)" bind:value={requisites} />
      </div>

      <label class="field">
        <span class="label">Адрес</span>
        <textarea bind:value={legalAddress} rows="2" maxlength="500"></textarea>
      </label>

      <label class="field">
        <span class="label">ФИО, должность и контакты руководителя и ответственного за работу сайта</span>
        <textarea bind:value={responsible} rows="3" maxlength="500"></textarea>
      </label>

      <p class="hint">
        Эти данные подставляются в политику обработки персональных данных, согласие и другие
        юридические документы вместо полей в квадратных скобках.
      </p>

      <div class="actions">
        <Button loading={saving} onclick={() => void save()}>Сохранить</Button>
      </div>
    </div>
  {/if}

  {#if import.meta.env.DEV}
    <PageBadge id="ORG-SETTINGS" />
  {/if}
</section>

<style>
  .page {
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
    width: 100%;
  }

  .card {
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
    padding: var(--space-5);
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
    background: var(--surface);
  }

  h2 {
    margin: 0;
    font-size: var(--font-lg);
  }

  h3 {
    margin: 0;
    font-size: var(--font-md);
    color: var(--text-description);
  }

  .grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(240px, 1fr));
    gap: var(--space-4);
  }

  .field {
    display: flex;
    flex-direction: column;
    gap: var(--field-label-gap);
    min-width: 0;
  }

  textarea {
    width: 100%;
    padding: var(--space-3);
    border: 1px solid var(--field-border);
    border-radius: var(--radius-sm);
    background: var(--surface);
    color: var(--text);
    font: inherit;
    font-size: var(--font-md);
    box-sizing: border-box;
  }

  textarea:focus-visible {
    border-color: var(--primary-border);
    box-shadow: inset 0 0 0 2px var(--focus-soft);
    outline: none;
  }

  .hint {
    margin: 0;
    font-size: var(--font-sm);
    color: var(--text-description);
  }

  .actions {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-2);
  }

  .alert,
  .loading {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    padding: var(--space-3) var(--space-4);
    border: 1px solid var(--error-border);
    border-radius: var(--radius-sm);
    background: var(--danger-bg);
    color: var(--error-text);
  }

  .loading {
    border-color: var(--border-secondary);
    background: var(--surface);
    color: var(--text-description);
  }
</style>
