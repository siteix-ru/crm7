<script lang="ts">
  import { onMount } from 'svelte';
  import { ApiError } from '../../lib/api/client';
  import { getDatabaseSettings, saveDatabaseSettings, testDatabaseSettings } from '../../lib/api/admin';
  import { type DatabaseSettings } from '../../lib/api/types';
  import { auth } from '../../lib/stores/auth.svelte';
  import { settingsBadgeId } from '../../lib/dev/page-badges';
  import { formatDateTime } from '../../lib/format';
  import SettingsShell from '../../lib/components/settings/SettingsShell.svelte';
  import Button from '../../lib/components/ui/Button.svelte';
  import Icon from '../../lib/components/ui/Icon.svelte';
  import Input from '../../lib/components/ui/Input.svelte';
  import LogoLoader from '../../lib/components/ui/LogoLoader.svelte';

  type Tone = 'ok' | 'warn' | 'error' | 'idle';
  type BusyAction = '' | 'check' | 'save';

  interface DatabaseDraft {
    host: string;
    port: string;
    database: string;
    user: string;
    password: string;
  }

  let db = $state<DatabaseSettings | null>(null);
  let draft = $state<DatabaseDraft>({
    host: '',
    port: '3306',
    database: '',
    user: '',
    password: ''
  });
  let checkResult = $state<{ server: string; checkedAt: string } | null>(null);
  let loading = $state(true);
  let busyAction = $state<BusyAction>('');
  let loadError = $state('');
  let actionError = $state('');
  let notice = $state('');

  const canManageDatabase = $derived(auth.can('roles.manage'));
  const pageBadgeId = $derived(settingsBadgeId('database'));

  const sourceLabel = $derived(
    db === null ? '—' : db.source === 'file' ? 'Файл database.json' : '.env и окружение'
  );

  const isDirty = $derived.by(() => {
    if (db === null) {
      return false;
    }
    return (
      draft.host !== db.host ||
      draft.port !== String(db.port) ||
      draft.database !== db.database ||
      draft.user !== db.user ||
      draft.password !== ''
    );
  });

  const connectionChip = $derived.by((): { text: string; tone: Tone } => {
    if (loadError || actionError) {
      return { text: 'Проверка не удалась', tone: 'error' };
    }
    if (checkResult) {
      return { text: 'Подключение проверено', tone: 'ok' };
    }
    if (isDirty) {
      return { text: 'Есть изменения', tone: 'warn' };
    }
    return { text: 'Не проверялось', tone: 'idle' };
  });

  onMount(() => {
    void loadDatabase();
  });

  async function loadDatabase(): Promise<void> {
    if (!canManageDatabase) {
      loading = false;
      return;
    }

    loading = true;
    loadError = '';

    try {
      const settings = await getDatabaseSettings();
      if (!settings) {
        throw new ApiError('bad_response', 'Сервер вернул некорректный ответ');
      }
      db = settings;
      fillDraft(settings);
    } catch (cause) {
      loadError = cause instanceof ApiError ? cause.message : 'Не удалось загрузить настройки базы данных';
    } finally {
      loading = false;
    }
  }

  function fillDraft(settings: DatabaseSettings): void {
    draft = {
      host: settings.host,
      port: String(settings.port),
      database: settings.database,
      user: settings.user,
      password: ''
    };
  }

  function databasePayload(): {
    host: string;
    port: number;
    database: string;
    user: string;
    password?: string;
  } {
    return {
      host: draft.host,
      port: Number(draft.port) || 0,
      database: draft.database,
      user: draft.user,
      ...(draft.password !== '' ? { password: draft.password } : {})
    };
  }

  async function checkDatabase(): Promise<void> {
    if (busyAction !== '') {
      return;
    }

    busyAction = 'check';
    actionError = '';
    notice = '';

    try {
      const result = await testDatabaseSettings(databasePayload());
      if (!result?.server) {
        throw new ApiError('bad_response', 'Сервер вернул некорректный ответ');
      }
      checkResult = { server: result.server, checkedAt: new Date().toISOString() };
      notice = 'Подключение установлено';
    } catch (cause) {
      checkResult = null;
      actionError = cause instanceof ApiError ? cause.message : 'Не удалось подключиться к базе данных';
    } finally {
      busyAction = '';
    }
  }

  async function saveDatabase(): Promise<void> {
    if (busyAction !== '') {
      return;
    }

    busyAction = 'save';
    actionError = '';
    notice = '';

    try {
      const saved = await saveDatabaseSettings(databasePayload());
      if (!saved) {
        throw new ApiError('bad_response', 'Сервер вернул некорректный ответ');
      }
      db = saved;
      fillDraft(saved);
      checkResult = null;
      notice = [
        'Настройки сохранены. При необходимости войдите заново — сессии прежней базы не действуют.',
        ...(saved.warnings ?? [])
      ].join(' ');
    } catch (cause) {
      actionError = cause instanceof ApiError ? cause.message : 'Не удалось сохранить настройки базы данных';
    } finally {
      busyAction = '';
    }
  }
</script>

<SettingsShell
  title="База данных"
  description="Настройки подключения к MySQL/MariaDB"
  actionsLabel="Действия"
>
  {#snippet meta()}
    {#if db}
      <span class="chip idle">{sourceLabel}</span>
      {#if isDirty}
        <span class="chip warn">Несохранённые изменения</span>
      {/if}
    {/if}
  {/snippet}

  {#snippet primary()}
    {#if db}
      <Button
        loading={busyAction === 'save'}
        disabled={busyAction !== '' || !isDirty}
        onclick={() => void saveDatabase()}
      >
        <Icon name="check" size={16} />
        Сохранить
      </Button>
    {/if}
  {/snippet}

  {#snippet children()}
    {#if !canManageDatabase}
      <div class="card empty">
        <span class="empty-icon"><Icon name="key" size={24} /></span>
        <h2>Нет доступа</h2>
        <p class="hint">Для управления базой данных требуется право <code>roles.manage</code>.</p>
      </div>
    {:else if loading}
      <div class="center"><LogoLoader size={30} label="Загружаем данные…" /></div>
    {:else}
      {#if loadError}
        <div class="alert" role="alert">
          <Icon name="close-circle" size={18} />
          <span>{loadError}</span>
          <Button size="sm" variant="text" onclick={() => void loadDatabase()}>Повторить</Button>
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

      {#if db}
        <div class="card">
          <div class="card-head">
            <div class="title">
              <span class="icon"><Icon name="database" size={20} /></span>
              <div>
                <h2>Подключение</h2>
                <p class="hint">Параметры, с которыми CRM7 обращается к базе данных</p>
              </div>
            </div>
            <div class="card-actions">
              <span
                class="status-chip"
                class:ok={connectionChip.tone === 'ok'}
                class:warn={connectionChip.tone === 'warn'}
                class:error={connectionChip.tone === 'error'}
                class:idle={connectionChip.tone === 'idle'}>{connectionChip.text}</span
              >
              <Button
                size="sm"
                variant="ghost"
                title="Проверить текущие параметры подключения"
                loading={busyAction === 'check'}
                disabled={busyAction !== ''}
                onclick={() => void checkDatabase()}
              >
                <Icon name="refresh" size={14} />
                Проверить подключение
              </Button>
            </div>
          </div>

          <dl class="facts">
            <div>
              <dt>Источник настроек</dt>
              <dd>{sourceLabel}</dd>
            </div>
            <div>
              <dt>Файл конфигурации</dt>
              <dd class="mono">{db.file}</dd>
            </div>
            <div>
              <dt>Пароль</dt>
              <dd>{db.has_password ? 'Задан' : 'Не задан'}</dd>
            </div>
          </dl>

          <section class="group">
            <h3>Адрес сервера</h3>
            <div class="grid two">
              <Input label="Сервер" bind:value={draft.host} placeholder="127.0.0.1" />
              <Input label="Порт" type="number" bind:value={draft.port} />
            </div>
          </section>

          <section class="group">
            <h3>Учётные данные</h3>
            <div class="grid two">
              <Input label="База данных" bind:value={draft.database} placeholder="crm_prod" />
              <Input label="Пользователь" bind:value={draft.user} placeholder="crm_app" />
            </div>
            <div class="grid one">
              <Input
                label={draft.password !== ''
                  ? 'Новый пароль'
                  : db.has_password
                    ? 'Пароль (задан)'
                    : 'Пароль'}
                type="password"
                bind:value={draft.password}
                placeholder={db.has_password ? 'Оставьте пустым, чтобы не менять' : ''}
                autocomplete="new-password"
              />
            </div>
          </section>

          <div class="callout warn">
            <Icon name="info" size={18} />
            <div>
              <strong>Смена базы данных прерывает текущие сессии.</strong>
              <p class="hint">
                Сохранение сначала проверяет подключение, затем записывает конфигурацию рядом с
                <span class="mono">.env</span>; прежний файл остаётся как
                <span class="mono">database.json.bak</span>. После смены базы войдите заново.
              </p>
            </div>
          </div>
        </div>
      {:else if !loadError}
        <div class="card empty">
          <span class="empty-icon"><Icon name="database" size={24} /></span>
          <h2>Настройки не найдены</h2>
          <p class="hint">Не удалось загрузить текущие настройки базы данных.</p>
          <Button onclick={() => void loadDatabase()}>
            <Icon name="refresh" size={16} />
            Повторить
          </Button>
        </div>
      {/if}

      {#if checkResult}
        <div class="card result">
          <div class="card-head">
            <div class="title">
              <span class="icon ok"><Icon name="check-circle" size={20} /></span>
              <div>
                <h2>Проверка подключения</h2>
                <p class="hint">Последний успешный тест настроек</p>
              </div>
            </div>
            <span class="status-chip ok">Успешно</span>
          </div>
          <dl class="facts">
            <div>
              <dt>Сервер базы данных</dt>
              <dd class="mono">{checkResult.server}</dd>
            </div>
            <div>
              <dt>Время проверки</dt>
              <dd>{formatDateTime(checkResult.checkedAt)}</dd>
            </div>
            <div>
              <dt>Адрес</dt>
              <dd class="mono">{draft.host}:{draft.port}</dd>
            </div>
          </dl>
        </div>
      {/if}
    {/if}
  {/snippet}
</SettingsShell>

<style>
  h2,
  h3 {
    margin: 0;
    font-size: 16px;
    font-weight: 600;
  }

  h3 {
    margin-bottom: var(--space-3);
    color: var(--text-description);
    font-size: 12px;
    font-weight: 500;
    text-transform: uppercase;
    letter-spacing: 0.04em;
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

  .center {
    display: grid;
    place-items: center;
    padding: var(--space-6);
  }

  .card-head {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: var(--space-4);
    margin-bottom: var(--space-5);
  }

  .card-actions {
    display: flex;
    align-items: center;
    justify-content: flex-end;
    flex-wrap: wrap;
    gap: var(--space-3);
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

  .icon.ok {
    background: var(--success-bg);
    color: var(--success-text);
  }

  .chip,
  .status-chip {
    display: inline-flex;
    align-items: center;
    min-height: 24px;
    padding: 2px 10px;
    border-radius: var(--radius-pill);
    font-size: 12px;
    font-weight: 500;
    white-space: nowrap;
  }

  .chip {
    background: var(--fill-tertiary);
    color: var(--text-description);
  }

  .chip.warn,
  .status-chip.warn {
    background: var(--warning-bg);
    color: var(--warning-text);
  }

  .status-chip {
    background: var(--fill-tertiary);
    color: var(--text-description);
  }

  .status-chip.ok {
    background: var(--success-bg);
    color: var(--success-text);
  }

  .status-chip.error {
    background: var(--error-bg);
    color: var(--error-text);
  }

  .facts {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 180px), 1fr));
    gap: var(--space-3);
    margin: 0 0 var(--space-5);
    padding-bottom: var(--space-4);
    border-bottom: 1px solid var(--border);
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
  }

  .group {
    margin-top: var(--space-5);
  }

  .grid {
    display: grid;
    gap: var(--space-4);
  }

  .grid.two {
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 220px), 1fr));
  }

  .grid.one {
    grid-template-columns: minmax(0, 1fr);
  }

  .callout {
    display: flex;
    align-items: flex-start;
    gap: var(--space-3);
    margin-top: var(--space-5);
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

  .alert,
  .notice {
    display: flex;
    align-items: center;
    gap: var(--space-3);
    padding: 10px 12px;
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    font-size: 13px;
  }

  .alert span,
  .notice span {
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

  .result .facts {
    margin-bottom: 0;
    padding-bottom: 0;
    border-bottom: 0;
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

    .card-actions {
      justify-content: flex-start;
      width: 100%;
    }

    .facts,
    .grid.two {
      grid-template-columns: 1fr;
    }
  }
</style>
