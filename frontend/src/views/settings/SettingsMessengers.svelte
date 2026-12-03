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
  import { router } from '../../lib/router.svelte';
  import { settingsBadgeId } from '../../lib/dev/page-badges';
  import { formatDateTime } from '../../lib/format';
  import SettingsShell from '../../lib/components/settings/SettingsShell.svelte';
  import ToolbarMenu from '../../lib/components/layout/ToolbarMenu.svelte';
  import Button from '../../lib/components/ui/Button.svelte';
  import Icon from '../../lib/components/ui/Icon.svelte';
  import Input from '../../lib/components/ui/Input.svelte';
  import Modal from '../../lib/components/ui/Modal.svelte';
  import LogoLoader from '../../lib/components/ui/LogoLoader.svelte';

  type ChannelCode = 'max' | 'telegram';
  type ChannelAction = 'save' | 'check' | 'webhook' | 'delete';
  type StatusTone = 'ok' | 'warn' | 'error' | 'idle';

  /** Вкладка = один бот. Порядок задаёт и меню в шапке, и адрес по умолчанию. */
  interface ChannelTab {
    code: ChannelCode;
    title: string;
    icon: string;
  }

  /** Черновик формы: то, что пользователь видит, но ещё не отправил на сервер. */
  interface ChannelDraft {
    enabled: boolean;
    token: string;
    webhookUrl: string;
  }

  interface ChannelMeta {
    purpose: string;
    tokenHint: string;
  }

  const CHANNEL_TABS: ChannelTab[] = [
    { code: 'max', title: 'MAX', icon: 'chat' },
    { code: 'telegram', title: 'Telegram', icon: 'send' }
  ];

  const DEFAULT_CHANNEL: ChannelCode = 'max';

  const CHANNEL_META: Record<string, ChannelMeta> = {
    max: {
      purpose: 'Бот MAX для уведомлений и привязки сотрудников',
      tokenHint: 'Токен выдаёт платформа MAX для бизнеса при создании бота.'
    },
    telegram: {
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

  const settingsRoute = $derived.by(() => {
    const parts = router.current.path.split('/').filter(Boolean);
    return { sub: parts[2] ? decodeURIComponent(parts[2]) : '' };
  });

  const channelTab = $derived<ChannelCode>(
    CHANNEL_TABS.some((item) => item.code === settingsRoute.sub)
      ? (settingsRoute.sub as ChannelCode)
      : DEFAULT_CHANNEL
  );

  const activeTab = $derived(
    CHANNEL_TABS.find((item) => item.code === channelTab) ?? CHANNEL_TABS[0]
  );

  const activeChannel = $derived(channels.find((item) => item.channel === channelTab) ?? null);
  const activeMeta = $derived(metaFor(channelTab));

  const pageBadgeId = $derived(settingsBadgeId('messengers', channelTab));

  const anyBusy = $derived(Object.values(busyAction).some((value) => value !== ''));

  const description = $derived(`${activeTab.title}: токен бота, проверка связи и webhook`);

  const statusChip = $derived(activeChannel ? statusOf(activeChannel) : null);

  /** Подставлять свой адрес имеет смысл только на публичном HTTPS-домене. */
  const publicHttps = $derived(
    typeof window !== 'undefined' && window.location.protocol === 'https:'
  );

  // Смена вкладки не должна тащить уведомление от прошлого канала.
  $effect(() => {
    const tab = channelTab;
    actionError = '';
    notice = '';
  });

  // Неизвестный подраздел в адресе ведёт на первый канал.
  $effect(() => {
    if (!router.current.path.startsWith('/settings/messengers/')) {
      return;
    }

    if (CHANNEL_TABS.some((item) => item.code === settingsRoute.sub)) {
      return;
    }

    router.navigate(`/settings/messengers/${DEFAULT_CHANNEL}`, true);
  });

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

  /** Статус канала для подсказки в меню: состояние видно до открытия вкладки. */
  function tabHint(code: string): string {
    const channel = channels.find((item) => item.channel === code);
    return channel ? statusOf(channel).text : 'Не загружено';
  }

  function tabTitle(code: string): string {
    return CHANNEL_TABS.find((item) => item.code === code)?.title ?? code;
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
      notice = `${tabTitle(item.channel)}: настройки сохранены`;
    });
  }

  async function checkChannel(item: MessengerChannelSettings): Promise<void> {
    await run(item.channel, 'check', async () => {
      const result = await checkMessengerChannel(item.channel);
      setChannels((await listMessengerChannels()).items, false);

      const title = tabTitle(item.channel);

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
      notice = `${tabTitle(item.channel)}: токен удалён, канал отключён`;
    });
  }
</script>

<SettingsShell title="Мессенджеры" {description} actionsLabel="Действия">
  {#snippet actions()}
    {#if canManage}
      <div class="page-menu">
        <ToolbarMenu
          label="Каналы мессенджеров"
          triggerLabel={activeTab.title}
          triggerIcon={activeTab.icon}
          items={CHANNEL_TABS.map((item) => ({
            id: item.code,
            label: item.title,
            icon: item.icon,
            radio: true,
            checked: item.code === channelTab,
            title: tabHint(item.code),
            onclick: () => router.navigate(`/settings/messengers/${item.code}`)
          }))}
          menuAlign="end"
        />
      </div>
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

      {#if activeChannel}
        {@const status = statusOf(activeChannel)}
        {@const busy = busyAction[activeChannel.channel] ?? ''}

        {#if drafts[activeChannel.channel]}
          <article class="card channel" class:is-off={!drafts[activeChannel.channel].enabled}>
            <header class="channel-head">
              <span class="channel-icon"><Icon name={activeTab.icon} size={20} /></span>
              <div class="channel-title">
                <h2>{activeTab.title}</h2>
                <p class="channel-purpose">{activeMeta.purpose}</p>
              </div>
              <div class="channel-flags">
                <span
                  class="status-chip"
                  class:ok={status.tone === 'ok'}
                  class:warn={status.tone === 'warn'}
                  class:error={status.tone === 'error'}
                  class:idle={status.tone === 'idle'}>{status.text}</span
                >
                {#if isDirty(activeChannel)}
                  <span class="dirty">Несохранённые изменения</span>
                {/if}
              </div>
            </header>

            <dl class="facts">
              <div>
                <dt>Токен</dt>
                <dd>
                  {activeChannel.has_token
                    ? `Сохранён ${activeChannel.token_masked}`
                    : 'Не сохранён'}
                </dd>
              </div>
              <div>
                <dt>Бот</dt>
                <dd>
                  {activeChannel.bot_name
                    ? `${activeChannel.bot_name}${activeChannel.bot_id ? ` · ${activeChannel.bot_id}` : ''}`
                    : 'Не определён'}
                </dd>
              </div>
              <div>
                <dt>Проверено</dt>
                <dd>
                  {activeChannel.last_check_at
                    ? formatDateTime(activeChannel.last_check_at)
                    : 'Не проверялось'}
                </dd>
              </div>
              <div>
                <dt>Webhook</dt>
                <dd>{activeChannel.has_webhook_secret ? 'Секрет создан' : 'Не настроен'}</dd>
              </div>
            </dl>

            {#if activeChannel.last_check_error}
              <p class="inline-error">
                <Icon name="close-circle" size={16} />
                <span>Последняя проверка: {errorText(activeChannel.last_check_error)}</span>
              </p>
            {/if}

            {#if tokenMissing(activeChannel)}
              <p class="inline-warn">
                <Icon name="info" size={16} />
                <span>Канал включён, но токен не задан — проверка и отправка не пройдут.</span>
              </p>
            {/if}

            <div class="groups">
              <section class="group">
                <h3>Подключение</h3>
                <label class="switch">
                  <input type="checkbox" bind:checked={drafts[activeChannel.channel].enabled} />
                  <span>Канал включён</span>
                </label>
                <Input
                  label={activeChannel.has_token ? 'Новый токен (задан)' : 'Токен бота'}
                  type="password"
                  autocomplete="new-password"
                  placeholder={activeChannel.has_token
                    ? 'Оставьте пустым, чтобы не менять'
                    : 'Вставьте токен бота'}
                  bind:value={drafts[activeChannel.channel].token}
                />
                {#if activeMeta.tokenHint}
                  <p class="hint">{activeMeta.tokenHint}</p>
                {/if}
              </section>

              <section class="group">
                <h3>Webhook</h3>
                <Input
                  label="Публичный HTTPS-адрес"
                  placeholder="https://crm.example.ru/api/v2/webhooks/…"
                  error={webhookError(activeChannel.channel)}
                  bind:value={drafts[activeChannel.channel].webhookUrl}
                />
                {#if publicHttps}
                  <div class="endpoint">
                    <span class="endpoint-label">Адрес этой установки</span>
                    <code>{webhookEndpoint(activeChannel.channel)}</code>
                    <Button
                      variant="ghost"
                      size="sm"
                      onclick={() => useOwnEndpoint(activeChannel.channel)}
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
                onclick={() => void saveChannel(activeChannel)}>Сохранить</Button
              >
              <Button
                variant="ghost"
                loading={busy === 'check'}
                disabled={busy !== ''}
                onclick={() => void checkChannel(activeChannel)}>Проверить соединение</Button
              >
              <Button
                variant="ghost"
                loading={busy === 'webhook'}
                disabled={busy !== '' || !webhookReady(activeChannel.channel)}
                title={webhookReady(activeChannel.channel)
                  ? undefined
                  : 'Сначала укажите HTTPS-адрес'}
                onclick={() => void setupWebhook(activeChannel)}>Установить webhook</Button
              >
              {#if activeChannel.has_token}
                <span class="spacer"></span>
                <Button
                  variant="danger"
                  loading={busy === 'delete'}
                  disabled={busy !== ''}
                  onclick={() => askRemoveToken(activeChannel)}>Удалить токен</Button
                >
              {/if}
            </footer>
          </article>
        {/if}
      {:else if channels.length === 0}
        <div class="card">
          <h2>Каналы не настроены</h2>
          <p class="hint">
            В таблице <code>messenger_channels</code> нет записей. Примените миграции — MAX и
            Telegram создаются автоматически.
          </p>
        </div>
      {:else}
        <div class="card">
          <h2>Канал не найден</h2>
          <p class="hint">В настройках нет канала {activeTab.title}. Обновите страницу.</p>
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
    Канал {removeTarget ? tabTitle(removeTarget.channel) : ''} будет отключён, а сохранённый токен и
    секрет webhook удалены. Привязки сотрудников перестанут получать сообщения, пока вы не зададите
    новый токен.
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
  .page-menu {
    display: inline-flex;
    min-width: 0;
  }

  @media (max-width: 480px) {
    .page-menu :global(.trigger-label) {
      display: none;
    }
  }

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
