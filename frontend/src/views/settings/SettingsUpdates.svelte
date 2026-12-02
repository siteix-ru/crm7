<script lang="ts">
  import { onMount, onDestroy } from 'svelte';
  import { ApiError } from '../../lib/api/client';
  import { applyUpdate, checkUpdates, getUpdateStatus, type UpdateCheck, type UpdateState, type UpdateStatus } from '../../lib/api/updates';
  import { auth } from '../../lib/stores/auth.svelte';
  import { router } from '../../lib/router.svelte';
  import { settingsBadgeId } from '../../lib/dev/page-badges';
  import { APP_VERSION } from '../../lib/about';
  import SettingsShell from '../../lib/components/settings/SettingsShell.svelte';
  import Button from '../../lib/components/ui/Button.svelte';
  import Icon from '../../lib/components/ui/Icon.svelte';
  import Spinner from '../../lib/components/ui/Spinner.svelte';

  let updateCheck = $state<UpdateCheck | null>(null);
  let updateStatus = $state<UpdateStatus | null>(null);
  let updateBusy = $state(false);
  let updateStarting = $state(false);
  let updateError = $state('');
  let updateNotice = $state('');
  let updateChecked = $state(false);
  let updatePoll: ReturnType<typeof setInterval> | null = null;

  const canManageTech = $derived(auth.can('roles.manage'));

  const pageBadgeId = $derived(settingsBadgeId('updates'));

  const updateStateLabels: Record<UpdateState, string> = {
    idle: 'Проверка не запускалась',
    queued: 'Запрос отправлен',
    running: 'Обновление выполняется',
    success: 'Обновление завершено',
    failed: 'Ошибка обновления',
    busy: 'Обновление уже выполняется',
    stalled: 'Служба обновления не отвечает',
    not_configured: 'Автообновление не настроено'
  };

  function updateStateLabel(state: UpdateState): string {
    return updateStateLabels[state] ?? state;
  }

  onMount(() => {
    if (canManageTech) {
      void checkForUpdates();
    }
  });

  onDestroy(() => {
    stopUpdatePolling();
  });

  async function checkForUpdates(): Promise<void> {
    updateBusy = true;
    updateError = '';
    updateNotice = '';

    try {
      updateCheck = await checkUpdates(APP_VERSION);
      const result = await getUpdateStatus(APP_VERSION);
      updateStatus = result.status;

      if (result.status.state === 'queued' || result.status.state === 'running') {
        startUpdatePolling();
      }
    } catch (cause) {
      updateError = cause instanceof ApiError ? cause.message : 'Не удалось проверить обновления';
    } finally {
      updateChecked = true;
      updateBusy = false;
    }
  }

  async function startUpdate(): Promise<void> {
    if (!updateCheck?.release) {
      return;
    }

    if (!confirm(`Обновить CRM7 до ${updateCheck.latest_version ?? updateCheck.release.version}? Сайт кратко перезапустится.`)) {
      return;
    }

    updateStarting = true;
    updateError = '';
    updateNotice = '';

    try {
      const result = await applyUpdate(APP_VERSION);
      updateStatus = result.status;
      updateNotice = `Обновление до ${result.target_version} запущено.`;
      startUpdatePolling();
    } catch (cause) {
      updateError = cause instanceof ApiError ? cause.message : 'Не удалось запустить обновление';
    } finally {
      updateStarting = false;
    }
  }

  function startUpdatePolling(): void {
    stopUpdatePolling();
    updatePoll = setInterval(() => void pollUpdateStatus(), 3000);
    void pollUpdateStatus();
  }

  function stopUpdatePolling(): void {
    if (updatePoll !== null) {
      clearInterval(updatePoll);
      updatePoll = null;
    }
  }

  async function pollUpdateStatus(): Promise<void> {
    try {
      const result = await getUpdateStatus(APP_VERSION);
      updateStatus = result.status;

      if (result.status.state === 'success') {
        stopUpdatePolling();
        updateNotice = `CRM7 обновлён до ${result.status.target_version ?? 'новой версии'}. Перезагрузка страницы…`;
        setTimeout(() => window.location.reload(), 3000);
      } else if (['failed', 'busy', 'stalled', 'not_configured'].includes(result.status.state)) {
        stopUpdatePolling();
        updateError = result.status.message ?? updateStateLabel(result.status.state);
      }
    } catch {
      // keep polling while the site restarts
    }
  }
</script>

<SettingsShell
  title="Обновления"
  description="Проверка и применение обновлений CRM7"
  actionsLabel="Действия"
>
  {#snippet actions()}
    {#if canManageTech}
      <Button loading={updateBusy} onclick={() => void checkForUpdates()}>
        <Icon name="refresh" size={16} />
        Проверить обновления
      </Button>
    {/if}
  {/snippet}

  {#snippet primary()}
    {#if updateCheck?.update_available && updateCheck.release && updateCheck.configured}
      <Button
        variant="success"
        loading={updateStarting}
        disabled={updateStatus?.state === 'queued' || updateStatus?.state === 'running'}
        onclick={() => void startUpdate()}
      >
        <Icon name="download" size={16} />
        Обновить до {updateCheck.latest_version ?? updateCheck.release.version}
      </Button>
    {/if}
  {/snippet}

  {#snippet children()}
    {#if !canManageTech}
      <div class="card">
        <h2>Нет доступа</h2>
        <p class="hint">Для управления обновлениями требуется право <code>roles.manage</code>.</p>
      </div>
    {:else if updateError}
      <div class="alert">{updateError}</div>
    {:else if updateNotice}
      <div class="notice">{updateNotice}</div>
    {/if}

    {#if canManageTech}
      {#if updateCheck}
        <div class="card">
          <div class="grid">
            <div>
              <div class="label">Текущая версия</div>
              <div>{updateCheck.current_version ?? 'не определена'}</div>
            </div>
            <div>
              <div class="label">Доступная версия</div>
              <div>{updateCheck.latest_version ?? '—'}</div>
            </div>
          </div>

          {#if updateCheck.release}
            <p class="hint">{updateCheck.release.released_at} · {updateCheck.release.notes}</p>
          {:else}
            <p class="hint">Обновлений нет.</p>
          {/if}

          {#if updateCheck.chain.length > 1}
            <p class="hint">
              Будет применено обновлений: {updateCheck.chain.length} —
              {updateCheck.chain.map((item) => item.version).join(' → ')}
            </p>
          {/if}

          {#if !updateCheck.configured}
            <p class="hint">
              Автообновление не настроено: каталог <span class="mono">CRM7_UPDATE_DIR</span> недоступен.
              Используйте CLI <span class="mono">python deploy/crm7_updater.py --apply</span>.
            </p>
          {/if}
        </div>
      {/if}

      {#if updateStatus && updateStatus.state !== 'idle'}
        <div class="card">
          <h3>Статус: {updateStateLabel(updateStatus.state)}</h3>
          {#if updateStatus.target_version}
            <p class="hint">Версия: {updateStatus.target_version}</p>
          {/if}
          {#if updateStatus.message}
            <p class="hint">{updateStatus.message}</p>
          {/if}
          {#if updateStatus.log_tail}
            <pre class="log">{updateStatus.log_tail}</pre>
          {/if}
        </div>
      {/if}
    {/if}
  {/snippet}
</SettingsShell>

<style>
  .grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 200px), 1fr));
    gap: var(--space-3);
  }

  .label {
    color: var(--text-description);
    font-size: 12px;
    margin-bottom: 4px;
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

  .alert {
    padding: 10px 12px;
    border: 1px solid var(--error-border);
    border-radius: var(--radius-sm);
    background: var(--error-bg);
    color: var(--error-text);
    font-size: 13px;
  }

  .notice {
    padding: 10px 12px;
    border-radius: var(--radius-sm);
    background: var(--success-bg);
    color: var(--success-text);
    font-size: 13px;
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
  }
</style>