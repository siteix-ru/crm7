<script lang="ts">
  import { onMount } from 'svelte';
  import { ApiError } from '../../lib/api/client';
  import {
    checkMessengerChannel,
    deleteMessengerToken,
    listMessengerChannels,
    registerMessengerWebhook,
    saveMessengerChannel,
    type MessengerChannelSettings,
    type MessengerCheckResult
  } from '../../lib/api/messengers';
  import { auth } from '../../lib/stores/auth.svelte';
  import { router } from '../../lib/router.svelte';
  import { settingsBadgeId } from '../../lib/dev/page-badges';
  import { formatDateTime } from '../../lib/format';
  import SettingsShell from '../../lib/components/settings/SettingsShell.svelte';
  import Button from '../../lib/components/ui/Button.svelte';
  import Icon from '../../lib/components/ui/Icon.svelte';
  import Input from '../../lib/components/ui/Input.svelte';
  import Spinner from '../../lib/components/ui/Spinner.svelte';

  let messengerChannels = $state<MessengerChannelSettings[]>([]);
  let messengerTokens = $state<Record<string, string>>({ max: '', telegram: '' });
  let messengerWebhookUrls = $state<Record<string, string>>({ max: '', telegram: '' });
  let messengerChecks = $state<Record<string, MessengerCheckResult | undefined>>({});
  let messengerNotice = $state('');
  let loading = $state(true);
  let error = $state('');
  let busy = $state(false);

  const canManageMessengers = $derived(auth.can('messengers.manage'));

  const pageBadgeId = $derived(settingsBadgeId('messengers'));

  onMount(() => {
    void loadMessengers();
  });

  async function loadMessengers(): Promise<void> {
    if (!canManageMessengers) {
      loading = false;
      return;
    }

    loading = true;
    error = '';

    try {
      messengerChannels = (await listMessengerChannels()).items;
    } catch (cause) {
      error = cause instanceof ApiError ? cause.message : 'Не удалось загрузить каналы';
    } finally {
      loading = false;
    }
  }

  async function refreshMessengers(): Promise<void> {
    messengerChannels = (await listMessengerChannels()).items;
  }

  async function saveMessenger(channel: string): Promise<void> {
    busy = true;
    messengerNotice = '';
    error = '';
    try {
      const item = messengerChannels.find((entry) => entry.channel === channel);
      messengerChannels = (await saveMessengerChannel(channel, item?.enabled ?? false, messengerTokens[channel] ?? '')).items;
      messengerTokens = { ...messengerTokens, [channel]: '' };
      messengerNotice = 'Настройки мессенджера сохранены';
    } catch (cause) {
      error = cause instanceof ApiError ? cause.message : 'Не удалось сохранить настройки';
    } finally {
      busy = false;
    }
  }

  async function checkMessenger(channel: string): Promise<void> {
    busy = true;
    error = '';
    try {
      const result = await checkMessengerChannel(channel);
      messengerChecks = { ...messengerChecks, [channel]: result };
      await refreshMessengers();
    } catch (cause) {
      error = cause instanceof ApiError ? cause.message : 'Проверка не выполнена';
    } finally {
      busy = false;
    }
  }

  async function removeMessengerToken(channel: string): Promise<void> {
    if (!window.confirm('Удалить сохранённый токен? Канал будет отключён.')) {
      return;
    }
    busy = true;
    error = '';
    try {
      messengerChannels = (await deleteMessengerToken(channel)).items;
      messengerNotice = 'Токен удалён';
    } catch (cause) {
      error = cause instanceof ApiError ? cause.message : 'Не удалось удалить токен';
    } finally {
      busy = false;
    }
  }

  async function registerWebhook(channel: string): Promise<void> {
    busy = true;
    error = '';
    try {
      const result = await registerMessengerWebhook(channel, messengerWebhookUrls[channel] ?? '');
      messengerNotice = result.registered ? 'Webhook зарегистрирован' : 'Не удалось зарегистрировать webhook';
    } catch (cause) {
      error = cause instanceof ApiError ? cause.message : 'Не удалось зарегистрировать webhook';
    } finally {
      busy = false;
    }
  }
</script>

<SettingsShell
  title="Мессенджеры"
  description="Настройка каналов MAX и Telegram"
  actionsLabel="Действия"
>
  {#snippet leading()}
    {#if canManageMessengers}
      <Button variant="ghost" loading={busy} onclick={refreshMessengers}>
        <Icon name="refresh" size={16} />
        Обновить
      </Button>
    {/if}
  {/snippet}

  {#snippet children()}
    {#if !canManageMessengers}
      <div class="card">
        <h2>Нет доступа</h2>
        <p class="hint">Для управления мессенджерами требуется право <code>messengers.manage</code>.</p>
      </div>
    {:else if loading}
      <div class="center"><Spinner size={26} /></div>
    {:else if error}
      <div class="alert" role="alert">{error}</div>
    {:else}
      {#if messengerNotice}<p class="hint">{messengerNotice}</p>{/if}
      {#each messengerChannels as channel (channel.channel)}
        <div class="card">
          <h2>{channel.channel === 'max' ? 'MAX' : 'Telegram'}</h2>
          <p class="hint">
            Токен: {channel.has_token ? `сохранён ${channel.token_masked}` : 'не сохранён'}.
            Статус: {channel.last_check_status === 'ok' ? 'подключено' : channel.last_check_status === 'error' ? 'ошибка' : 'не проверялось'}.
            {#if channel.bot_name}Бот: {channel.bot_name} ({channel.bot_id ?? ''}).{/if}
            {#if channel.last_check_error}Ошибка: {channel.last_check_error}.{/if}
            {#if channel.last_check_at}Проверено: {formatDateTime(channel.last_check_at)}.{/if}
          </p>
          <label class="checkbox">
            <input type="checkbox" bind:checked={channel.enabled} /> Включить канал
          </label>
          <div class="grid">
            <label class="field">
              <span class="label">Новый токен (оставьте пустым, чтобы не менять)</span>
              <Input type="password" bind:value={messengerTokens[channel.channel]} />
            </label>
            <label class="field">
              <span class="label">HTTPS URL webhook</span>
              <Input bind:value={messengerWebhookUrls[channel.channel]} placeholder="https://example.com/webhooks/..." />
            </label>
          </div>
          <div class="actions">
            <Button loading={busy} onclick={() => void saveMessenger(channel.channel)}>Сохранить</Button>
            <Button variant="ghost" loading={busy} onclick={() => void checkMessenger(channel.channel)}>Проверить соединение</Button>
            <Button variant="ghost" loading={busy} onclick={() => void registerWebhook(channel.channel)}>Установить webhook</Button>
            {#if channel.has_token}
              <Button variant="danger" loading={busy} onclick={() => void removeMessengerToken(channel.channel)}>Удалить токен</Button>
            {/if}
          </div>
          {#if messengerChecks[channel.channel]}
            <p class="hint">{messengerChecks[channel.channel]?.message ?? ''}</p>
          {/if}
        </div>
      {/each}
      {#if messengerChannels.length === 0}
        <div class="card">
          <p class="hint">Каналы не настроены.</p>
        </div>
      {/if}
    {/if}
  {/snippet}
</SettingsShell>

<style>
  .center {
    display: grid;
    place-items: center;
    padding: var(--space-6);
  }

  .grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 200px), 1fr));
    gap: var(--space-3);
  }

  .field {
    display: flex;
    flex-direction: column;
    gap: 4px;
    color: var(--text-description);
    font-size: 12px;
    min-width: 0;
  }

  .field .label {
    font-weight: 500;
  }

  .field input {
    width: 100%;
    height: 34px;
    padding: 0 10px;
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    background: var(--surface);
    color: var(--text);
    font: inherit;
    font-size: 13px;
    box-sizing: border-box;
  }

  .field input:focus {
    border-color: var(--primary);
    box-shadow: 0 0 0 2px var(--focus-ring);
    outline: none;
  }

  .actions {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-2);
  }

  .checkbox {
    display: flex;
    align-items: center;
    gap: 8px;
    font-size: 13px;
    color: var(--text);
    cursor: pointer;
  }

  .hint {
    margin: 0;
    color: var(--text-description);
    font-size: 12px;
    line-height: 1.5;
  }

  .alert {
    padding: 10px 12px;
    border: 1px solid var(--error-border);
    border-radius: var(--radius-sm);
    background: var(--error-bg);
    color: var(--error-text);
    font-size: 13px;
  }
</style>