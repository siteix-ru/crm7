<script lang="ts">
  import { onDestroy, onMount } from 'svelte';
  import { ApiError } from '../../lib/api/client';
  import {
    applyUpdate,
    checkUpdates,
    getUpdateStatus,
    type UpdateCheck,
    type UpdateState,
    type UpdateStatus
  } from '../../lib/api/updates';
  import { auth } from '../../lib/stores/auth.svelte';
  import { settingsBadgeId } from '../../lib/dev/page-badges';
  import { APP_VERSION } from '../../lib/about';
  import { formatDate, formatDateTime } from '../../lib/format';
  import SettingsShell from '../../lib/components/settings/SettingsShell.svelte';
  import Button from '../../lib/components/ui/Button.svelte';
  import Icon from '../../lib/components/ui/Icon.svelte';
  import Modal from '../../lib/components/ui/Modal.svelte';
  import Spinner from '../../lib/components/ui/Spinner.svelte';

  type Tone = 'ok' | 'warn' | 'error' | 'idle';

  const stateLabels: Record<UpdateState, string> = {
    idle: 'Проверка не запускалась',
    queued: 'Запрос отправлен',
    running: 'Обновление выполняется',
    success: 'Обновление завершено',
    failed: 'Ошибка обновления',
    busy: 'Обновление уже выполняется',
    stalled: 'Служба обновления не отвечает',
    not_configured: 'Автообновление не настроено'
  };

  const stateTones: Record<UpdateState, Tone> = {
    idle: 'idle',
    queued: 'warn',
    running: 'warn',
    success: 'ok',
    failed: 'error',
    busy: 'warn',
    stalled: 'error',
    not_configured: 'idle'
  };

  let updateCheck = $state<UpdateCheck | null>(null);
  let updateStatus = $state<UpdateStatus | null>(null);
  let loadBusy = $state(false);
  let starting = $state(false);
  let loadError = $state('');
  let actionError = $state('');
  let notice = $state('');
  let pollWarning = $state('');
  let checkedAt = $state<string | null>(null);
  let confirmOpen = $state(false);
  let reloadAvailable = $state(false);
  let logEl: HTMLPreElement | null = $state(null);
  let pollTimer: ReturnType<typeof setTimeout> | null = null;
  let pollAttempts = 0;
  let pollDeadline = 0;

  const canManageTech = $derived(auth.can('roles.manage'));
  const pageBadgeId = $derived(settingsBadgeId('updates'));
  const releaseChain = $derived(updateCheck?.chain ?? []);
  const release = $derived(updateCheck?.release ?? null);
  const targetVersion = $derived(
    updateStatus?.target_version ??
      updateCheck?.latest_version ??
      updateCheck?.release?.version ??
      'новой версии'
  );

  const headerChip = $derived.by((): { text: string; tone: Tone } => {
    if (!canManageTech) {
      return { text: 'Нет доступа', tone: 'idle' };
    }
    if (updateStatus && ['queued', 'running'].includes(updateStatus.state)) {
      return { text: 'Обновление выполняется', tone: 'warn' };
    }
    if (updateStatus?.state === 'success') {
      return { text: 'Обновление завершено', tone: 'ok' };
    }
    if (updateStatus && ['failed', 'stalled'].includes(updateStatus.state)) {
      return { text: 'Ошибка обновления', tone: 'error' };
    }
    if (loadError) {
      return { text: 'Проверка не удалась', tone: 'error' };
    }
    if (loadBusy) {
      return { text: 'Проверка обновлений', tone: 'idle' };
    }
    if (!checkedAt) {
      return { text: 'Проверка не выполнялась', tone: 'idle' };
    }
    if (updateCheck?.update_available && updateCheck.release) {
      return { text: `Доступно обновление ${targetVersion}`, tone: 'warn' };
    }
    if (updateCheck && !updateCheck.configured) {
      return { text: 'Автообновление не настроено', tone: 'idle' };
    }
    return { text: 'Актуальная версия', tone: 'ok' };
  });

  const description = $derived.by((): string => {
    if (!canManageTech) {
      return 'Раздел доступен техническому администратору';
    }
    if (updateStatus && ['queued', 'running'].includes(updateStatus.state)) {
      return `Обновление до ${targetVersion} выполняется. Страницу можно не закрывать.`;
    }
    if (updateStatus?.state === 'success') {
      return `CRM7 обновлён до ${targetVersion}`;
    }
    if (loadError) {
      return 'Не удалось получить данные обновлений';
    }
    if (updateCheck?.update_available && updateCheck.release) {
      return `Доступна версия ${targetVersion}`;
    }
    if (checkedAt) {
      return 'Обновлений нет';
    }
    return 'Проверка и установка обновлений CRM7';
  });

  onMount(() => {
    if (canManageTech) {
      void checkForUpdates();
    }
  });

  onDestroy(() => {
    stopPolling();
  });

  $effect(() => {
    const log = updateStatus?.log_tail;
    if (log && logEl !== null) {
      queueMicrotask(() => {
        if (logEl !== null) {
          logEl.scrollTop = logEl.scrollHeight;
        }
      });
    }
  });

  function isActive(state: UpdateState | undefined): boolean {
    return state === 'queued' || state === 'running';
  }

  function stateLabel(state: UpdateState): string {
    return stateLabels[state] ?? state;
  }

  function errorText(cause: unknown, fallback: string): string {
    return cause instanceof ApiError ? cause.message : fallback;
  }

  function requirePayload<T>(payload: T | null, message: string): T {
    if (payload === null || typeof payload !== 'object') {
      throw new ApiError('bad_response', message);
    }
    return payload;
  }

  async function checkForUpdates(): Promise<void> {
    if (loadBusy) {
      return;
    }

    loadBusy = true;
    loadError = '';
    actionError = '';
    notice = '';
    pollWarning = '';

    try {
      const nextCheck = requirePayload(
        await checkUpdates(APP_VERSION),
        'Сервер вернул некорректный ответ при проверке обновлений'
      );
      const result = requirePayload(
        await getUpdateStatus(APP_VERSION),
        'Сервер вернул некорректный ответ о состоянии обновления'
      );
      const nextStatus = requirePayload(
        result.status ?? null,
        'Сервер вернул некорректный ответ о состоянии обновления'
      );

      updateCheck = nextCheck;
      updateStatus = nextStatus;
      checkedAt = new Date().toISOString();
      reloadAvailable = nextStatus.state === 'success';

      if (isActive(nextStatus.state)) {
        startPolling();
      } else {
        stopPolling();
      }
    } catch (cause) {
      loadError = errorText(cause, 'Не удалось проверить обновления');
    } finally {
      loadBusy = false;
    }
  }

  function requestUpdate(): void {
    actionError = '';
    notice = '';
    confirmOpen = true;
  }

  async function confirmUpdate(): Promise<void> {
    if (!updateCheck?.release || starting) {
      return;
    }

    starting = true;
    actionError = '';
    notice = '';

    try {
      const result = requirePayload(
        await applyUpdate(APP_VERSION),
        'Сервер вернул некорректный ответ при запуске обновления'
      );
      const nextStatus = requirePayload(
        result.status ?? null,
        'Сервер вернул некорректный ответ о состоянии обновления'
      );

      updateStatus = nextStatus;
      confirmOpen = false;
      reloadAvailable = false;
      notice = `Запрос отправлен · ${result.request_id}`;
      startPolling();
    } catch (cause) {
      actionError = errorText(cause, 'Не удалось запустить обновление');
    } finally {
      starting = false;
    }
  }

  function startPolling(): void {
    stopPolling();
    pollAttempts = 0;
    pollWarning = '';
    pollDeadline = Date.now() + 15 * 60 * 1000;
    schedulePoll(3000);
  }

  function schedulePoll(delay?: number): void {
    const wait = delay ?? [3000, 5000, 10000][Math.min(pollAttempts, 2)];
    pollTimer = setTimeout(() => void pollUpdateStatus(), wait);
  }

  function stopPolling(): void {
    if (pollTimer !== null) {
      clearTimeout(pollTimer);
      pollTimer = null;
    }
  }

  async function pollUpdateStatus(): Promise<void> {
    if (Date.now() > pollDeadline) {
      stopPolling();
      pollWarning =
        'Обновление идёт дольше обычного — проверьте журнал обновления или состояние службы на сервере.';
      return;
    }

    try {
      const result = requirePayload(
        await getUpdateStatus(APP_VERSION),
        'Сервер вернул некорректный ответ о состоянии обновления'
      );
      const nextStatus = requirePayload(
        result.status ?? null,
        'Сервер вернул некорректный ответ о состоянии обновления'
      );

      updateStatus = nextStatus;
      pollWarning = '';
      pollAttempts = 0;

      if (nextStatus.state === 'success') {
        stopPolling();
        reloadAvailable = true;
        notice = `CRM7 обновлён до ${nextStatus.target_version ?? targetVersion}. Перезагрузите страницу.`;
        return;
      }

      if (['failed', 'busy', 'stalled', 'not_configured'].includes(nextStatus.state)) {
        stopPolling();
        actionError = nextStatus.message ?? stateLabel(nextStatus.state);
        return;
      }
    } catch {
      pollAttempts += 1;
      pollWarning = 'Нет связи с сервером, продолжаем ждать.';
    }

    schedulePoll();
  }

  async function copyLog(): Promise<void> {
    try {
      await navigator.clipboard.writeText(updateStatus?.log_tail ?? '');
      notice = 'Журнал скопирован';
    } catch {
      actionError = 'Не удалось скопировать журнал';
    }
  }
</script>

<SettingsShell title="Обновления" {description} actionsLabel="Действия обновлений">
  {#snippet meta()}
    <span
      class="status-chip"
      class:ok={headerChip.tone === 'ok'}
      class:warn={headerChip.tone === 'warn'}
      class:error={headerChip.tone === 'error'}
      class:idle={headerChip.tone === 'idle'}>{headerChip.text}</span
    >
  {/snippet}

  {#snippet actions()}
    {#if canManageTech}
      <Button
        loading={loadBusy}
        disabled={isActive(updateStatus?.state)}
        onclick={() => void checkForUpdates()}
      >
        <Icon name="refresh" size={16} />
        Проверить обновления
      </Button>
    {/if}
  {/snippet}

  {#snippet primary()}
    {#if canManageTech && isActive(updateStatus?.state)}
      <span class="busy-chip"><Icon name="refresh" size={16} /> Обновление выполняется</span>
    {:else if canManageTech && reloadAvailable}
      <Button onclick={() => window.location.reload()}>
        <Icon name="refresh" size={16} />
        Перезагрузить страницу
      </Button>
    {:else if canManageTech && updateCheck?.update_available && updateCheck.release && updateCheck.configured}
      <Button variant="success" loading={starting} onclick={requestUpdate}>
        <Icon name="download" size={16} />
        Обновить до {targetVersion}
      </Button>
    {/if}
  {/snippet}

  {#snippet children()}
    {#if !canManageTech}
      <div class="card empty">
        <span class="empty-icon"><Icon name="key" size={24} /></span>
        <h2>Нет доступа</h2>
        <p class="hint">
          Для управления обновлениями требуется право <code>roles.manage</code>.
        </p>
      </div>
    {:else}
      {#if loadError}
        <div class="alert" role="alert">
          <Icon name="close-circle" size={18} />
          <span>{loadError}</span>
          <Button size="sm" variant="text" onclick={() => void checkForUpdates()}>
            Повторить
          </Button>
        </div>
      {/if}

      {#if actionError}
        <div class="alert" role="alert">
          <Icon name="close-circle" size={18} />
          <span>{actionError}</span>
        </div>
      {/if}

      {#if notice}
        <div class="notice" role="status" aria-live="polite">
          <Icon name="check-circle" size={18} />
          <span>{notice}</span>
        </div>
      {/if}

      {#if pollWarning}
        <div class="warning" role="status" aria-live="polite">
          <Icon name="info" size={18} />
          <span>{pollWarning}</span>
        </div>
      {/if}

      {#if updateCheck}
        <div class="card">
          <div class="card-head">
            <div>
              <h2>Версии</h2>
              <p class="hint">Версия установки, сборка интерфейса и данные публичного фида</p>
            </div>
            <a class="doc-link" href="https://update.crm7.ru/" target="_blank" rel="noreferrer">
              update.crm7.ru
              <Icon name="arrow-right" size={14} />
            </a>
          </div>

          <div class="metrics">
            <div class="metric">
              <span class="metric-label">Версия окружения</span>
              <strong class="mono">{updateCheck.current_version ?? '—'}</strong>
              <span class="metric-note">CRM7_VERSION на сервере</span>
            </div>
            <div class="metric">
              <span class="metric-label">Сборка интерфейса</span>
              <strong class="mono">{APP_VERSION}</strong>
              <span class="metric-note">APP_VERSION</span>
            </div>
            <div class="metric">
              <span class="metric-label">Доступна версия</span>
              <strong class="mono">{updateCheck.latest_version ?? '—'}</strong>
              <span class="metric-note">
                {release ? formatDate(release.released_at) : 'нет данных о релизе'}
              </span>
            </div>
          </div>

          {#if release}
            <div class="release-meta">
              <div>
                <span>Commit</span>
                <strong class="mono">{release.commit || '—'}</strong>
              </div>
              <div>
                <span>Минимальная версия</span>
                <strong class="mono">{release.min_from || '—'}</strong>
              </div>
              <div>
                <span>Фид обновлён</span>
                <strong>{formatDateTime(updateCheck.feed_generated_at)}</strong>
              </div>
              <div>
                <span>Проверено</span>
                <strong>{formatDateTime(checkedAt)}</strong>
              </div>
            </div>
            <p class="release-notes">{release.notes}</p>
          {:else}
            <p class="hint">
              Доступных релизов нет. Последняя проверка: {formatDateTime(checkedAt)}.
            </p>
          {/if}

          {#if !updateCheck.configured}
            <div class="callout warn">
              <Icon name="info" size={18} />
              <div>
                <strong>Автообновление не настроено</strong>
                <p class="hint">
                  Каталог обновлений на сервере недоступен. Установку нужно выполнить вручную —
                  см. инструкцию для администратора.
                </p>
                <a href="https://update.crm7.ru/manual/" target="_blank" rel="noreferrer">
                  Открыть инструкцию
                  <Icon name="arrow-right" size={14} />
                </a>
              </div>
            </div>
          {/if}

          {#if releaseChain.length > 0}
            <section class="chain">
              <div class="section-head">
                <h3>Цепочка обновлений</h3>
                <span class="hint">{releaseChain.length} шаг(ов)</span>
              </div>
              <ol>
                {#each releaseChain as item, index (item.version + index)}
                  <li>
                    <span class="step">{index + 1}</span>
                    <div class="chain-body">
                      <div class="chain-title">
                        <strong class="mono">{item.version}</strong>
                        {#if index === releaseChain.length - 1}
                          <span class="chip ok">целевая</span>
                        {/if}
                      </div>
                      <p class="hint">
                        {formatDate(item.released_at)}
                        · {item.commit || 'без commit'}
                        {#if item.images && Object.keys(item.images).length > 0}
                          · {Object.keys(item.images).join(', ')}
                        {/if}
                      </p>
                      <p class="hint">{item.notes}</p>
                    </div>
                  </li>
                {/each}
              </ol>
            </section>
          {/if}
        </div>
      {:else if !loadBusy && !loadError && checkedAt}
        <div class="card empty">
          <span class="empty-icon"><Icon name="download" size={24} /></span>
          <h2>Проверьте обновления</h2>
          <p class="hint">
            Данные ещё не загружены. Нажмите «Проверить обновления», чтобы узнать текущую и
            доступную версию.
          </p>
          <Button onclick={() => void checkForUpdates()}>
            <Icon name="refresh" size={16} />
            Проверить сейчас
          </Button>
        </div>
      {:else if loadBusy}
        <div class="card empty">
          <Spinner size={22} />
          <p class="hint">Проверяем обновления…</p>
        </div>
      {/if}

      {#if updateStatus && updateStatus.state !== 'idle'}
        <div class="card">
          <div class="card-head">
            <div>
              <h2>Состояние обновления</h2>
              <p class="hint">Данные службы автообновления на сервере</p>
            </div>
            <span
              class="status-chip"
              class:ok={stateTones[updateStatus.state] === 'ok'}
              class:warn={stateTones[updateStatus.state] === 'warn'}
              class:error={stateTones[updateStatus.state] === 'error'}
              class:idle={stateTones[updateStatus.state] === 'idle'}
              >{stateLabel(updateStatus.state)}</span
            >
          </div>

          <dl class="facts">
            <div>
              <dt>Целевая версия</dt>
              <dd class="mono">{updateStatus.target_version ?? '—'}</dd>
            </div>
            <div>
              <dt>Запросил</dt>
              <dd>{updateStatus.requested_by?.login ?? '—'}</dd>
            </div>
            <div>
              <dt>Обновлено</dt>
              <dd>{formatDateTime(updateStatus.updated_at)}</dd>
            </div>
            {#if updateStatus.exit_code !== undefined}
              <div>
                <dt>Код завершения</dt>
                <dd class="mono">{updateStatus.exit_code}</dd>
              </div>
            {/if}
          </dl>

          {#if updateStatus.message}
            <p class="status-message">{updateStatus.message}</p>
          {/if}

          {#if updateStatus.log_tail}
            <div class="log-head">
              <div>
                <strong>Журнал обновления</strong>
                <p class="hint">Последние 30 строк /var/log/crm7-updater/&lt;env&gt;.log</p>
              </div>
              <Button size="sm" variant="ghost" onclick={() => void copyLog()}>
                <Icon name="copy" size={14} />
                Копировать
              </Button>
            </div>
            <pre class="log" bind:this={logEl}>{updateStatus.log_tail}</pre>
          {/if}
        </div>
      {/if}
    {/if}
  {/snippet}
</SettingsShell>

<Modal
  open={confirmOpen}
  title="Обновить CRM7?"
  size="md"
  persistent={starting}
  onclose={() => {
    if (!starting) {
      confirmOpen = false;
    }
  }}
>
  {#snippet children()}
    <div class="dialog-content">
      <p>
        Будет установлена версия <strong class="mono">{targetVersion}</strong>. Текущая версия —
        <span class="mono">{updateCheck?.current_version ?? '—'}</span>.
      </p>

      {#if releaseChain.length > 1}
        <p class="hint">
          Шаги: {releaseChain.map((item) => item.version).join(' → ')}
        </p>
      {/if}

      <div class="callout warn">
        <Icon name="info" size={18} />
        <div>
          <strong>Сайт коротко перезапустится.</strong>
          <p class="hint">
            Перед каждым шагом создаётся backup. Пользователи увидят экран обслуживания; тех-админ
            и <span class="mono">/health</span> останутся доступны. Не выключайте сервер во время
            обновления.
          </p>
        </div>
      </div>

      <footer class="dialog-actions">
        <Button
          variant="ghost"
          disabled={starting}
          onclick={() => {
            confirmOpen = false;
          }}
        >
          Отмена
        </Button>
        <Button variant="success" loading={starting} onclick={() => void confirmUpdate()}>
          Обновить
        </Button>
      </footer>
    </div>
  {/snippet}
</Modal>

<style>
  h2,
  h3 {
    margin: 0;
    font-size: 16px;
    font-weight: 600;
  }

  h3 {
    font-size: 14px;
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
    overflow-wrap: anywhere;
  }

  .card-head {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: var(--space-4);
    margin-bottom: var(--space-5);
  }

  .card-head > div {
    min-width: 0;
  }

  .status-chip,
  .busy-chip,
  .chip {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    min-height: 24px;
    padding: 2px 10px;
    border-radius: var(--radius-pill);
    background: var(--warning-bg);
    color: var(--warning-text);
    font-size: 12px;
    font-weight: 500;
    white-space: nowrap;
  }

  .status-chip.ok,
  .chip.ok {
    background: var(--success-bg);
    color: var(--success-text);
  }

  .status-chip.error {
    background: var(--error-bg);
    color: var(--error-text);
  }

  .status-chip.idle,
  .busy-chip {
    background: var(--fill-tertiary);
    color: var(--text-description);
  }

  .busy-chip {
    min-height: 32px;
    padding: 4px 12px;
  }

  .alert,
  .notice,
  .warning {
    display: flex;
    align-items: center;
    gap: var(--space-3);
    padding: 10px 12px;
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    font-size: 13px;
  }

  .alert span,
  .notice span,
  .warning span {
    flex: 1 1 auto;
  }

  .alert {
    border-color: var(--error-border);
    background: var(--error-bg);
    color: var(--error-text);
  }

  .notice {
    border-color: var(--success-border);
    background: var(--success-bg);
    color: var(--success-text);
  }

  .warning {
    border-color: var(--warning-bg);
    background: var(--warning-bg);
    color: var(--warning-text);
  }

  .metrics {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 180px), 1fr));
    gap: var(--space-3);
  }

  .metric {
    display: flex;
    flex-direction: column;
    gap: 4px;
    min-width: 0;
    padding: var(--space-3);
    border: 1px solid var(--border-secondary);
    border-radius: var(--radius-sm);
    background: var(--surface);
  }

  .metric-label,
  .metric-note {
    color: var(--text-description);
    font-size: 12px;
  }

  .metric strong {
    font-size: 15px;
  }

  .release-meta {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 180px), 1fr));
    gap: var(--space-3);
    margin-top: var(--space-4);
  }

  .release-meta > div {
    display: flex;
    flex-direction: column;
    gap: 4px;
    min-width: 0;
  }

  .release-meta span {
    color: var(--text-description);
    font-size: 12px;
  }

  .release-meta strong {
    font-size: 13px;
    font-weight: 500;
  }

  .release-notes,
  .status-message {
    margin: var(--space-4) 0 0;
    font-size: 13px;
    line-height: 1.6;
  }

  .doc-link {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    color: var(--primary);
    font-size: 12px;
    text-decoration: none;
  }

  .doc-link:hover {
    text-decoration: underline;
  }

  .callout {
    display: flex;
    align-items: flex-start;
    gap: var(--space-3);
    margin-top: var(--space-4);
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

  .callout a {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    margin-top: var(--space-2);
    color: inherit;
    font-size: 12px;
    font-weight: 500;
  }

  .chain {
    margin-top: var(--space-5);
    padding-top: var(--space-4);
    border-top: 1px solid var(--border);
  }

  .section-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-3);
    margin-bottom: var(--space-3);
  }

  .chain ol {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .chain li {
    display: flex;
    align-items: flex-start;
    gap: var(--space-3);
    min-width: 0;
  }

  .step {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    flex: 0 0 auto;
    width: 26px;
    height: 26px;
    border-radius: var(--radius-pill);
    background: var(--primary-bg);
    color: var(--primary);
    font-size: 12px;
    font-weight: 600;
  }

  .chain-body {
    min-width: 0;
  }

  .chain-title {
    display: flex;
    align-items: center;
    gap: var(--space-2);
  }

  .chain-title strong {
    font-size: 13px;
  }

  .chain-body .hint {
    margin-top: 3px;
  }

  .facts {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 160px), 1fr));
    gap: var(--space-3);
    margin: 0;
  }

  .facts > div {
    min-width: 0;
  }

  .facts dt {
    color: var(--text-description);
    font-size: 12px;
  }

  .facts dd {
    margin: 4px 0 0;
    font-size: 13px;
    overflow-wrap: anywhere;
  }

  .log-head {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: var(--space-3);
    margin-top: var(--space-5);
    font-size: 13px;
  }

  .log-head .hint {
    margin-top: 3px;
  }

  .log {
    margin: var(--space-3) 0 0;
    padding: var(--space-3);
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    background: var(--surface);
    color: var(--text);
    font-family: var(--font-mono);
    font-size: 12px;
    line-height: 1.5;
    max-height: 300px;
    overflow: auto;
    white-space: pre-wrap;
    overflow-wrap: anywhere;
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

  .dialog-content {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
    font-size: 13px;
    line-height: 1.6;
  }

  .dialog-content p {
    margin: 0;
  }

  .dialog-content .callout {
    margin-top: 0;
  }

  .dialog-actions {
    display: flex;
    justify-content: flex-end;
    gap: var(--space-3);
    margin-top: var(--space-4);
    padding-top: var(--space-4);
    border-top: 1px solid var(--border);
  }

  @media (max-width: 720px) {
    .card-head,
    .log-head {
      flex-direction: column;
      align-items: flex-start;
    }

    .metrics,
    .release-meta,
    .facts {
      grid-template-columns: 1fr;
    }

    .log {
      max-height: 220px;
    }

    .dialog-actions {
      flex-direction: column-reverse;
    }

    .dialog-actions :global(button) {
      width: 100%;
    }
  }
</style>
