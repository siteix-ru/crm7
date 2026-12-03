<script lang="ts">
  import { onMount } from 'svelte';
  import { ApiError } from '../../lib/api/client';
  import { getDatabaseSettings, saveDatabaseSettings, testDatabaseSettings } from '../../lib/api/admin';
  import { type DatabaseSettings } from '../../lib/api/types';
  import { auth } from '../../lib/stores/auth.svelte';
  import { settingsBadgeId } from '../../lib/dev/page-badges';
  import SettingsShell from '../../lib/components/settings/SettingsShell.svelte';
  import Button from '../../lib/components/ui/Button.svelte';
  import Input from '../../lib/components/ui/Input.svelte';
  import LogoLoader from '../../lib/components/ui/LogoLoader.svelte';

  let db = $state<DatabaseSettings | null>(null);
  let dbPort = $state('3306');
  let dbPassword = $state('');
  let loading = $state(true);
  let error = $state('');
  let notice = $state('');
  let busy = $state(false);

  const canManageDatabase = $derived(auth.can('roles.manage'));

  const pageBadgeId = $derived(settingsBadgeId('database'));

  onMount(() => {
    void loadDatabase();
  });

  async function loadDatabase(): Promise<void> {
    if (!canManageDatabase) {
      loading = false;
      return;
    }

    loading = true;
    error = '';

    try {
      db = await getDatabaseSettings();

      if (db) {
        dbPort = String(db.port);
      }
    } catch (cause) {
      error = cause instanceof ApiError ? cause.message : 'Не удалось загрузить настройки базы данных';
    } finally {
      loading = false;
    }
  }

  function databasePayload(): {
    host: string;
    port: number;
    database: string;
    user: string;
    password?: string;
  } {
    return {
      host: db?.host ?? '',
      port: Number(dbPort) || 0,
      database: db?.database ?? '',
      user: db?.user ?? '',
      ...(dbPassword !== '' ? { password: dbPassword } : {})
    };
  }

  async function checkDatabase(): Promise<void> {
    busy = true;
    error = '';
    notice = '';

    try {
      const result = await testDatabaseSettings(databasePayload());
      notice = `Подключение установлено (сервер ${result.server})`;
    } catch (cause) {
      error = cause instanceof ApiError ? cause.message : 'Не удалось подключиться к базе данных';
    } finally {
      busy = false;
    }
  }

  async function saveDatabase(): Promise<void> {
    busy = true;
    error = '';
    notice = '';

    try {
      db = await saveDatabaseSettings(databasePayload());

      if (db) {
        dbPort = String(db.port);
        dbPassword = '';

        const warnings = db.warnings ?? [];
        notice = [
          'Настройки базы данных сохранены. При необходимости войдите заново — сессии прежней базы не действуют.',
          ...warnings
        ].join(' ');
      }
    } catch (cause) {
      error = cause instanceof ApiError ? cause.message : 'Не удалось сохранить настройки базы данных';
    } finally {
      busy = false;
    }
  }
</script>

<SettingsShell
  title="База данных"
  description="Настройки подключения к MySQL/MariaDB"
  actionsLabel="Действия"
>
  {#snippet primary()}
    {#if db}
      <Button loading={busy} onclick={saveDatabase}>Сохранить</Button>
    {/if}
  {/snippet}

  {#snippet actions()}
    {#if db}
      <Button variant="ghost" loading={busy} onclick={checkDatabase}>Проверить подключение</Button>
    {/if}
  {/snippet}

  {#snippet children()}
    {#if !canManageDatabase}
      <div class="card">
        <h2>Нет доступа</h2>
        <p class="hint">Для управления базой данных требуется право <code>roles.manage</code>.</p>
      </div>
    {:else if loading}
      <div class="center"><LogoLoader size={30} label="Загружаем данные…" /></div>
    {:else if error}
      <div class="alert" role="alert">{error}</div>
    {:else if db}
      <div class="card">
        <h2>База данных</h2>

        <p class="hint">
          Источник настроек:
          {db.source === 'file' ? 'файл database.json (задан в этой форме)' : '.env и переменные окружения'} ·
          <span class="mono">{db.file}</span>
        </p>

        <div class="grid">
          <Input label="Сервер" bind:value={db.host} placeholder="127.0.0.1" />
          <Input label="Порт" type="number" bind:value={dbPort} />
          <Input label="База данных" bind:value={db.database} placeholder="crm_prod" />
          <Input label="Пользователь" bind:value={db.user} placeholder="crm_app" />
          <Input
            label={db.has_password ? 'Пароль (задан)' : 'Пароль'}
            type="password"
            bind:value={dbPassword}
            placeholder={db.has_password ? 'Оставьте пустым, чтобы не менять' : ''}
            autocomplete="new-password"
          />
        </div>

        <p class="hint">
          Сохранение сначала проверяет подключение, затем пишет файл рядом с .env (прежний файл сохраняется как
          database.json.bak). После смены базы данных войдите заново: сессии хранятся в базе.
        </p>
      </div>
    {:else}
      <div class="card">
        <h2>Настройки не найдены</h2>
        <p class="hint">Не удалось загрузить текущие настройки базы данных.</p>
      </div>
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
</style>