<script lang="ts">
  import { onMount } from 'svelte';
  import { ApiError } from '../../lib/api/client';
  import { config } from '../../lib/config';
  import {
    checkMessengerChannel,
    deleteMessengerToken,
    listMessengerChannels,
    registerMessengerWebhook,
    saveMessengerChannel,
    type MessengerChannelSettings
  } from '../../lib/api/messengers';
  import { auth } from '../../lib/stores/auth.svelte';
  import { settingsBadgeId } from '../../lib/dev/page-badges';
  import { formatDateTime } from '../../lib/format';
  import SettingsShell from '../../lib/components/settings/SettingsShell.svelte';
  import Button from '../../lib/components/ui/Button.svelte';
  import Icon from '../../lib/components/ui/Icon.svelte';
  import Input from '../../lib/components/ui/Input.svelte';
  import Modal from '../../lib/components/ui/Modal.svelte';
  import LogoLoader from '../../lib/components/ui/LogoLoader.svelte';

  type ChannelAction = 'save' | 'check' | 'webhook' | 'delete';

  /** Черновик формы: то, что пользователь видит, но ещё не отправил на сервер. */
  interface ChannelDraft {
    enabled: boolean;
    token: string;
    webhookUrl: string;
  }

  interface ChannelMeta {
    title: string;
    icon: string;
    purpose: string;
    tokenHint: string;
  }

  type StatusTone = 'ok' | 'warn' | 'error' | 'idle';

  const CHANNEL_META: Record<string, ChannelMeta> = {
    max: {
      title: 'MAX',
      icon: 'chat',
      purpose: 'Бот MAX для уведомлений и привязки сотрудников',
      tokenHint: 'Токен выдаёт платформа MAX для бизнеса при создании бота.'
    },
    telegram: {
      title: 'Telegram',
      icon: 'send',
      purpose: 'Бот Telegram для уведомлений и привязки сотрудников',
      tokenHint: 'Токен выдаёт @BotFather командой /newbot.'
    }
  };

  const WEBHOOK_STORAGE_PREFIX = 'crm.messengers.webhook.';

  /** Сервер хранит в last_check_error код, а не текст: переводим на месте. */
  const ERROR_TEXT: Record<string, string> = {
    token_missing: 'Токен не задан',
    auth_invalid: 'Провайдер отклонил токен',
    network_error: 'Нет связи с API провайдера',
    rate_limited: 'Провайдер ограничил частоту запросов',
    api_error: 'Провайдер вернул ошибку',
    bad_response: 'Некорректный ответ провайдера',
    invalid_recipient: 'Некорректный получатель',
    recipient_blocked: 'Получатель заблокировал бота',
    channel_disabled: 'Канал выключен',
    provider_exception: 'Сбой провайдера',
    unknown_channel: 'Неизвестный канал'
  };

  let channels = $state<MessengerChannelSettings[]>([]);
  let drafts = $state<Record<string, ChannelDraft>>({});
  /** Действие выполняется отдельно для каждого канала: проверка MAX не блокирует Telegram. */
  let busyAction = $state<Record<string, ChannelAction | ''>>({});
  let loading = $state(true);
  let refreshing = $state(false);
  let loadError = $state('');
  let actionError = $state('');
  let notice = $state('');
  let removeTarget = $state<MessengerChannelSettings | null>(null);

  const canManage = $derived(auth.can('messengers.manage'));
  const pageBadgeId = $derived(settingsBadgeId('messengers'));

  const anyBusy = $derived(Object.values(busyAction).some((value) => value !== ''));
  const connectedCount = $derived(
    channels.filter((item) => item.enabled && item.last_check_status === 'ok').length
  );

  const statusChip = $derived.by(() => {
    if (channels.length === 0) {
      return null;
    }

    if (!channels.some((item) => item.enabled)) {
      return { text: 'Каналы выключены', tone: 'idle' as StatusTone };
    }

    return connectedCount === channels.length
      ? { text: `Подключено: ${channels.length}`, tone: 'ok' as StatusTone }
      : { text: `Подключено: ${connectedCount} из ${channels.length}`, tone: 'warn' as StatusTone };
  });

  /** Подставлять свой адрес имеет смысл только на публичном HTTPS-домене. */
  const publicHttps = $derived(
    typeof window !== 'undefined' && window.location.protocol === 'https:'
  );

  onMount(() => {
    void load();
  });

  async function load(): Promise<void> {
    if (!canManage) {
      loading = false;
      return;
    }

    loading = true;
    loadError = '';

    try {
      setChannels((await listMessengerChannels()).items, false);
    } catch (cause) {
      loadError = cause instanceof ApiError ? cause.message : 'Не удалось загрузить каналы';
    } finally {
      loading = false;
    }
  }

  /**
   * Серверные данные обновляются отдельно от черновиков: после проверки связи
   * нельзя стирать токен, который пользователь уже начал вводить.
   */
  function setChannels(items: MessengerChannelSettings[], resetDrafts: boolean): void {
    const nextDrafts: Record<string, ChannelDraft> = {};

    for (const item of items) {
      const previous = drafts[item.channel];

      nextDrafts[item.channel] = {
        enabled: resetDrafts || previous === undefined ? item.enabled : previous.enabled,
        token: resetDrafts ? '' : (previous?.token ?? ''),
        webhookUrl: previous ? previous.webhookUrl : readStoredWebhook(item.channel)
      };
    }

    channels = items;
    drafts = nextDrafts;
  }

  function readStoredWebhook(channel: string): string {
    try {
      return window.localStorage.getItem(`${WEBHOOK_STORAGE_PREFIX}${channel}`) ?? '';
    } catch {
      return '';
    }
  }

  function storeWebhook(channel: string, url: string): void {
    try {
      window.localStorage.setItem(`${WEBHOOK_STORAGE_PREFIX}${channel}`, url);
    } catch {
      // Приватный режим или запрет хранилища: адрес просто не запомнится.
    }
  }

  function metaFor(channel: string): ChannelMeta {
    return (
      CHANNEL_META[channel] ?? {
        title: channel,
        icon: 'chat',
        purpose: 'Канал уведомлений',
        tokenHint: ''
      }
    );
  }

  function errorText(code: string | null): string {
    if (!code) {
      return 'Причина не указана';
    }

    return ERROR_TEXT[code] ?? code;
  }

  function isDirty(item: MessengerChannelSettings): boolean {
    const draft = drafts[item.channel];
    if (!draft) {
      return false;
    }

    return draft.enabled !== item.enabled || draft.token.trim() !== '';
  }

  function statusOf(item: MessengerChannelSettings): { text: string; tone: StatusTone } {
    if (!item.enabled) {
      return { text: 'Выключен', tone: 'idle' };
    }
    if (item.last_check_status === 'ok') {
      return { text: 'Подключено', tone: 'ok' };
    }
    if (item.last_check_status === 'error') {
      return { text: 'Ошибка', tone: 'error' };
    }

    return { text: 'Не проверялось', tone: 'warn' };
  }

  /** Канал включён, но токена нет ни на сервере, ни в поле ввода. */
  function tokenMissing(item: MessengerChannelSettings): boolean {
    const draft = drafts[item.channel];
    if (!draft) {
      return false;
    }

    return draft.enabled && !item.has_token && draft.token.trim() === '';
  }

  function webhookError(channel: string): string {
    const url = drafts[channel]?.webhookUrl.trim() ?? '';
    if (url === '' || url.startsWith('https://')) {
      return '';
    }

    return 'Адрес должен начинаться с https://';
  }

  function webhookReady(channel: string): boolean {
    return (drafts[channel]?.webhookUrl.trim() ?? '').startsWith('https://');
  }

  /** Публичный адрес обработчика этой установки — тот же, что собирает nginx. */
  function webhookEndpoint(channel: string): string {
    try {
      const base = new URL(config.apiV2Base, window.location.href);
      return `${base.origin}${base.pathname.replace(/\/+$/, '')}/webhooks/${channel}`;
    } catch {
      return '';
    }
  }

  function useOwnEndpoint(channel: string): void {
    const endpoint = webhookEndpoint(channel);
    const draft = drafts[channel];
    if (endpoint === '' || !draft) {
      return;
    }

    draft.webhookUrl = endpoint;
  }

  async function run(
    channel: string,
    action: ChannelAction,
    task: () => Promise<void>
  ): Promise<void> {
    busyAction = { ...busyAction, [channel]: action };
    actionError = '';
    notice = '';

    try {
      await task();
    } catch (cause) {
      actionError = cause instanceof ApiError ? cause.message : 'Не удалось выполнить действие';
    } finally {
      busyAction = { ...busyAction, [channel]: '' };
    }
  }

  async function refresh(): Promise<void> {
    if (refreshing || anyBusy) {
      return;
    }

    refreshing = true;
    actionError = '';
    notice = '';

    try {
      setChannels((await listMessengerChannels()).items, false);
      notice = 'Состояние каналов обновлено';
    } catch (cause) {
      actionError = cause instanceof ApiError ? cause.message : 'Не удалось обновить каналы';
    } finally {
      refreshing = false;
    }
  }

  async function saveChannel(item: MessengerChannelSettings): Promise<void> {
    const draft = drafts[item.channel];
    if (!draft) {
      return;
    }

    await run(item.channel, 'save', async () => {
      const items = (await saveMessengerChannel(item.channel, draft.enabled, draft.token.trim()))
        .items;
      setChannels(items, true);
      notice = `${metaFor(item.channel).title}: настройки сохранены`;
    });
  }

  async function checkChannel(item: MessengerChannelSettings): Promise<void> {
    await run(item.channel, 'check', async () => {
      const result = await checkMessengerChannel(item.channel);
      setChannels((await listMessengerChannels()).items, false);

      const title = metaFor(item.channel).title;

      if (result.connected) {
        notice = result.bot_name
          ? `${title}: соединение установлено, бот ${result.bot_name}`
          : `${title}: соединение установлено`;
      } else {
        actionError = `${title}: ${result.message ?? errorText(result.error_code)}`;
      }
    });
  }

  async function setupWebhook(item: MessengerChannelSettings): Promise<void> {
    const url = drafts[item.channel]?.webhookUrl.trim() ?? '';
    if (!url.startsWith('https://')) {
      return;
    }

    await run(item.channel, 'webhook', async () => {
      const result = await registerMessengerWebhook(item.channel, url);
      setChannels((await listMessengerChannels()).items, false);

      if (result.registered) {
        storeWebhook(item.channel, url);
        notice = 'Webhook зарегистрирован — провайдер будет присылать события в CRM7';
      } else {
        actionError =
          'Провайдер не принял webhook. Проверьте адрес и доступность установки из интернета.';
      }
    });
  }

  function askRemoveToken(item: MessengerChannelSettings): void {
    removeTarget = item;
  }

  async function confirmRemoveToken(): Promise<void> {
    const item = removeTarget;
    if (!item) {
      return;
    }

    await run(item.channel, 'delete', async () => {
      setChannels((await deleteMessengerToken(item.channel)).items, true);
      removeTarget = null;
      notice = `${metaFor(item.channel).title}: токен удалён, канал отключён`;
    });
  }
</script>

<SettingsShell
  title="Мессенджеры"
  description="Каналы MAX и Telegram: токен бота, проверка связи и webhook"
  actionsLabel="Действия"
>
  {#snippet actions()}
    {#if canManage}
      <Button
        variant="ghost"
        loading={refreshing}
        disabled={anyBusy}
        onclick={() => void refresh()}
      >
        <Icon name="refresh" size={16} />
        Обновить
      </Button>
    {/if}
  {/snippet}

  {#snippet meta()}
    {#if statusChip}
      <span
        class="status-chip"
        class:ok={statusChip.tone === 'ok'}
        class:error={statusChip.tone === 'error'}
        class:idle={statusChip.tone === 'idle'}>{statusChip.text}</span
      >
    {/if}
  {/snippet}

  {#snippet children()}
    {#if !canManage}
      <div class="card">
        <h2>Нет доступа</h2>
        <p class="hint">
          Для управления мессенджерами требуется право <code>messengers.manage</code>.
        </p>
      </div>
    {:else if loading}
      <div class="center"><LogoLoader size={30} label="Загружаем каналы…" /></div>
    {:else if loadError}
      <div class="alert" role="alert">
        <span>{loadError}</span>
        <Button variant="ghost" onclick={() => void load()}>Повторить</Button>
      </div>
    {:else}
      {#if notice}
        <div class="notice" role="status" aria-live="polite">{notice}</div>
      {/if}
      {#if actionError}
        <div class="alert" role="alert">{actionError}</div>
      {/if}

      {#each channels as channel (channel.channel)}
        {@const meta = metaFor(channel.channel)}
        {@const status = statusOf(channel)}
        {@const busy = busyAction[channel.channel] ?? ''}

        {#if drafts[channel.channel]}
          <article class="card channel" class:is-off={!drafts[channel.channel].enabled}>
            <header class="channel-head">
              <span class="channel-icon"><Icon name={meta.icon} size={20} /></span>
              <div class="channel-title">
                <h2>{meta.title}</h2>
                <p class="channel-purpose">{meta.purpose}</p>
              </div>
              <div class="channel-flags">
                <span
                  class="status-chip"
                  class:ok={status.tone === 'ok'}
                  class:warn={status.tone === 'warn'}
                  class:error={status.tone === 'error'}
                  class:idle={status.tone === 'idle'}>{status.text}</span
                >
                {#if isDirty(channel)}
                  <span class="dirty">Несохранённые изменения</span>
                {/if}
              </div>
            </header>

            <dl class="facts">
              <div>
                <dt>Токен</dt>
                <dd>{channel.has_token ? `Сохранён ${channel.token_masked}` : 'Не сохранён'}</dd>
              </div>
              <div>
                <dt>Бот</dt>
                <dd>
                  {channel.bot_name
                    ? `${channel.bot_name}${channel.bot_id ? ` · ${channel.bot_id}` : ''}`
                    : 'Не определён'}
                </dd>
              </div>
              <div>
                <dt>Проверено</dt>
                <dd>
                  {channel.last_check_at ? formatDateTime(channel.last_check_at) : 'Не проверялось'}
                </dd>
              </div>
              <div>
                <dt>Webhook</dt>
                <dd>{channel.has_webhook_secret ? 'Секрет создан' : 'Не настроен'}</dd>
              </div>
            </dl>

            {#if channel.last_check_error}
              <p class="inline-error">
                <Icon name="close-circle" size={16} />
                <span>Последняя проверка: {errorText(channel.last_check_error)}</span>
              </p>
            {/if}

            {#if tokenMissing(channel)}
              <p class="inline-warn">
                <Icon name="info" size={16} />
                <span>Канал включён, но токен не задан — проверка и отправка не пройдут.</span>
              </p>
            {/if}

            <div class="groups">
              <section class="group">
                <h3>Подключение</h3>
                <label class="switch">
                  <input type="checkbox" bind:checked={drafts[channel.channel].enabled} />
                  <span>Канал включён</span>
                </label>
                <Input
                  label={channel.has_token ? 'Новый токен (задан)' : 'Токен бота'}
                  type="password"
                  autocomplete="new-password"
                  placeholder={channel.has_token
                    ? 'Оставьте пустым, чтобы не менять'
                    : 'Вставьте токен бота'}
                  bind:value={drafts[channel.channel].token}
                />
                {#if meta.tokenHint}
                  <p class="hint">{meta.tokenHint}</p>
                {/if}
              </section>

              <section class="group">
                <h3>Webhook</h3>
                <Input
                  label="Публичный HTTPS-адрес"
                  placeholder="https://crm.example.ru/api/v2/webhooks/…"
                  error={webhookError(channel.channel)}
                  bind:value={drafts[channel.channel].webhookUrl}
                />
                {#if publicHttps}
                  <div class="endpoint">
                    <span class="endpoint-label">Адрес этой установки</span>
                    <code>{webhookEndpoint(channel.channel)}</code>
                    <Button
                      variant="ghost"
                      size="sm"
                      onclick={() => useOwnEndpoint(channel.channel)}
                    >
                      Подставить
                    </Button>
                  </div>
                {:else}
                  <p class="hint">
                    Нужен публичный адрес с HTTPS: локальный стенд из интернета недоступен.
                  </p>
                {/if}
                <p class="hint">
                  Webhook нужен для привязки сотрудников — CRM7 проверяет секрет в каждом запросе
                  провайдера.
                </p>
              </section>
            </div>

            <footer class="channel-actions">
              <Button
                loading={busy === 'save'}
                disabled={busy !== ''}
                onclick={() => void saveChannel(channel)}>Сохранить</Button
              >
              <Button
                variant="ghost"
                loading={busy === 'check'}
                disabled={busy !== ''}
                onclick={() => void checkChannel(channel)}>Проверить соединение</Button
              >
              <Button
                variant="ghost"
                loading={busy === 'webhook'}
                disabled={busy !== '' || !webhookReady(channel.channel)}
                title={webhookReady(channel.channel) ? undefined : 'Сначала укажите HTTPS-адрес'}
                onclick={() => void setupWebhook(channel)}>Установить webhook</Button
              >
              {#if channel.has_token}
                <span class="spacer"></span>
                <Button
                  variant="danger"
                  loading={busy === 'delete'}
                  disabled={busy !== ''}
                  onclick={() => askRemoveToken(channel)}>Удалить токен</Button
                >
              {/if}
            </footer>
          </article>
        {/if}
      {/each}

      {#if channels.length === 0}
        <div class="card">
          <p class="hint">Каналы не настроены.</p>
        </div>
      {/if}
    {/if}
  {/snippet}
</SettingsShell>

<Modal
  open={removeTarget !== null}
  title="Удалить токен?"
  size="sm"
  onclose={() => (removeTarget = null)}
>
  <p class="hint">
    Канал {removeTarget ? metaFor(removeTarget.channel).title : ''} будет отключён, а сохранённый
    токен и секрет webhook удалены. Привязки сотрудников перестанут получать сообщения, пока вы не
    зададите новый токен.
  </p>
  <div class="modal-actions">
    <Button variant="ghost" onclick={() => (removeTarget = null)}>Отмена</Button>
    <Button
      variant="danger"
      loading={removeTarget !== null && busyAction[removeTarget.channel] === 'delete'}
      onclick={() => void confirmRemoveToken()}>Удалить токен</Button
    >
  </div>
</Modal>

<style>
  .center {
    display: grid;
    place-items: center;
    padding: var(--space-6);
  }

  .status-chip,
  .dirty {
    display: inline-flex;
    align-items: center;
    min-height: 24px;
    padding: 2px 10px;
    border-radius: 999px;
    background: var(--warning-bg);
    color: var(--warning-text);
    font-size: 12px;
    font-weight: 500;
    white-space: nowrap;
  }

  .status-chip.ok {
    background: var(--success-bg);
    color: var(--success-text);
  }

  .status-chip.error {
    background: var(--error-bg);
    color: var(--error-text);
  }

  .status-chip.idle {
    background: var(--fill-tertiary);
    color: var(--text-description);
  }

  .notice {
    padding: 10px 12px;
    border: 1px solid var(--success-border);
    border-radius: var(--radius-sm);
    background: var(--success-bg);
    color: var(--success-text);
    font-size: 13px;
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

  .channel {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
  }

  .channel-head {
    display: flex;
    align-items: flex-start;
    flex-wrap: wrap;
    gap: var(--space-3);
  }

  .channel-icon {
    display: grid;
    place-items: center;
    flex: 0 0 auto;
    width: 40px;
    height: 40px;
    border-radius: var(--radius-sm);
    background: var(--primary-bg);
    color: var(--primary);
  }

  .channel.is-off .channel-icon {
    background: var(--fill-tertiary);
    color: var(--muted);
  }

  .channel-title {
    flex: 1 1 220px;
    min-width: 0;
  }

  .channel-title h2 {
    margin: 0;
    font-size: var(--font-lg);
  }

  .channel-purpose {
    margin: 2px 0 0;
    color: var(--text-description);
    font-size: 12px;
  }

  .channel-flags {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--space-2);
    margin-left: auto;
  }

  .facts {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 120px), 1fr));
    gap: var(--space-3);
    margin: 0;
    padding: var(--space-3);
    border-radius: var(--radius-sm);
    background: var(--fill-tertiary);
  }

  .facts div {
    min-width: 0;
  }

  .facts dt {
    color: var(--text-description);
    font-size: 11px;
    font-weight: 500;
    letter-spacing: 0.04em;
    text-transform: uppercase;
  }

  .facts dd {
    margin: 2px 0 0;
    font-size: 13px;
    overflow-wrap: anywhere;
  }

  .inline-error,
  .inline-warn {
    display: flex;
    align-items: flex-start;
    gap: var(--space-2);
    margin: 0;
    padding: 8px 10px;
    border-radius: var(--radius-sm);
    font-size: 12px;
    line-height: 1.5;
    overflow-wrap: anywhere;
  }

  .inline-error {
    background: var(--error-bg);
    color: var(--error-text);
  }

  .inline-warn {
    background: var(--warning-bg);
    color: var(--warning-text);
  }

  .groups {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: var(--space-5);
  }

  .group {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
    min-width: 0;
  }

  .group h3 {
    margin: 0;
    color: var(--text-description);
    font-size: 13px;
    font-weight: 600;
    letter-spacing: 0.04em;
    text-transform: uppercase;
  }

  .switch {
    display: flex;
    align-items: center;
    gap: 8px;
    min-height: 32px;
    color: var(--text);
    font-size: 13px;
    cursor: pointer;
  }

  .switch input {
    width: 16px;
    height: 16px;
    accent-color: var(--primary);
    cursor: pointer;
  }

  .endpoint {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--space-2);
    padding: 8px 10px;
    border: 1px dashed var(--border);
    border-radius: var(--radius-sm);
    background: var(--fill-tertiary);
    font-size: 12px;
  }

  .endpoint-label {
    color: var(--text-description);
  }

  .endpoint code {
    flex: 1 1 180px;
    min-width: 0;
    color: var(--text);
    font-size: 12px;
    overflow-wrap: anywhere;
  }

  .channel-actions {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--space-2);
  }

  .spacer {
    flex: 1 1 auto;
  }

  .hint {
    margin: 0;
    color: var(--text-description);
    font-size: 12px;
    line-height: 1.5;
  }

  .modal-actions {
    display: flex;
    justify-content: flex-end;
    gap: var(--space-2);
    margin-top: var(--space-4);
  }

  @media (max-width: 900px) {
    .groups {
      grid-template-columns: 1fr;
    }
  }

  @media (max-width: 480px) {
    .channel-flags {
      width: 100%;
      margin-left: 0;
    }

    .spacer {
      display: none;
    }

    .channel-actions :global(button) {
      flex: 1 1 auto;
    }

    .endpoint {
      align-items: flex-start;
    }
  }
</style>
