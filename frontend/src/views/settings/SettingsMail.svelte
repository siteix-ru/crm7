<script lang="ts">
  import { untrack } from 'svelte';
  import { ApiError } from '../../lib/api/client';
  import { Sequence } from '../../lib/async-sequence';
  import {
    clearQueue,
    getEmailSettings,
    listTemplates,
    listQueue,
    saveEmailSettings,
    saveTemplate,
    sendTestEmail,
    testEmailConnection
  } from '../../lib/api/admin';
  import {
    listSchedules,
    saveSchedule,
    deleteSchedule,
    sendScheduleNow
  } from '../../lib/api/schedules';
  import { listManagers } from '../../lib/api/requests';
  import { type EmailSettings, type EmailTemplate, type EmailQueueItem, type ReportSchedule, type ManagerItem } from '../../lib/api/types';
  import { auth } from '../../lib/stores/auth.svelte';
  import { appSettings } from '../../lib/stores/app-settings.svelte';
  import { router } from '../../lib/router.svelte';
  import { settingsBadgeId } from '../../lib/dev/page-badges';
  import { emailTypeLabel, queueStatusLabel } from '../../lib/labels';
  import { formatDateTime } from '../../lib/format';
  import SettingsShell from '../../lib/components/settings/SettingsShell.svelte';
  import ToolbarMenu from '../../lib/components/layout/ToolbarMenu.svelte';
  import Button from '../../lib/components/ui/Button.svelte';
  import Input from '../../lib/components/ui/Input.svelte';
  import Spinner from '../../lib/components/ui/Spinner.svelte';

  type MailTab = 'smtp' | 'templates' | 'schedules' | 'queue';

  const mailTabs: { code: MailTab; title: string; icon: string }[] = [
    { code: 'smtp', title: 'SMTP', icon: 'mail' },
    { code: 'templates', title: 'Шаблоны писем', icon: 'requests' },
    { code: 'schedules', title: 'Расписание отчётов', icon: 'calendar' },
    { code: 'queue', title: 'Очередь отправки', icon: 'send' }
  ];

  const canManageMail = $derived(auth.can('mail.manage'));
  const canManageMailSend = $derived(auth.can('mail.send'));
  const mailEnabled = $derived(appSettings.mailEnabled);

  const settingsRoute = $derived.by(() => {
    const parts = router.current.path.split('/').filter(Boolean);
    const sub = parts[2] ? decodeURIComponent(parts[2]) : '';
    return { sub };
  });

  const visibleMailTabs = $derived(
    mailTabs.filter((item) => (item.code === 'smtp' ? canManageMail : canManageMailSend))
  );

  const mailTab = $derived<MailTab>(
    visibleMailTabs.some((item) => item.code === settingsRoute.sub)
      ? (settingsRoute.sub as MailTab)
      : (visibleMailTabs[0]?.code ?? 'smtp')
  );

  const activeMailTab = $derived(visibleMailTabs.find((item) => item.code === mailTab));

  const pageBadgeId = $derived(settingsBadgeId('mail', mailTab));

  // Данные
  let settings = $state<EmailSettings | null>(null);
  let templates = $state<EmailTemplate[]>([]);
  let queue = $state<EmailQueueItem[]>([]);
  let schedules = $state<ReportSchedule[]>([]);
  let managers = $state<ManagerItem[]>([]);
  let loading = $state(true);
  let error = $state('');
  let notice = $state('');
  let busy = $state(false);
  let queueBusy = $state(false);
  let loadedTabs = $state<MailTab[]>([]);
  const loadSequence = new Sequence();

  let password = $state('');
  let portInput = $state('465');
  let testTo = $state('');
  let templateCode = $state('');
  let templateSubject = $state('');
  let templateBody = $state('');

  let editingId = $state<number | null>(null);
  let scheduleTitle = $state('');
  let scheduleType = $state('summary');
  let scheduleFrequency = $state('daily');
  let scheduleTime = $state('09:00');
  let scheduleDayOfWeek = $state('1');
  let scheduleDayOfMonth = $state('1');
  let scheduleRecipients = $state<number[]>([]);
  let scheduleExtra = $state('');
  let scheduleActive = $state(true);

  // Каждый подраздел грузит только свои данные и только один раз.
  // untrack нужен, чтобы Effect следил лишь за active tab, а не за самими данными.
  $effect(() => {
    const tab = mailTab;
    void loadDataForTab(tab);
  });

  async function loadDataForTab(tab: MailTab): Promise<void> {
    const enabled = untrack(() => mailEnabled);
    const canSmtp = untrack(() => canManageMail);
    const canSend = untrack(() => canManageMailSend);
    const alreadyLoaded = untrack(() => loadedTabs.includes(tab));

    if (!enabled || alreadyLoaded || (tab === 'smtp' ? !canSmtp : !canSend)) {
      return;
    }

    const token = loadSequence.next();
    loading = true;
    error = '';

    try {
      if (tab === 'smtp') {
        settings = await getEmailSettings();
        portInput = String(settings.port);
      } else if (tab === 'templates') {
        templates = await listTemplates();
        if (templates.length > 0) {
          selectTemplate(templates[0]);
        }
      } else if (tab === 'schedules') {
        schedules = await listSchedules();
        managers = (await listManagers()).items;
      } else if (tab === 'queue') {
        queue = await listQueue();
      }

      if (!loadSequence.isCurrent(token)) {
        return;
      }

      const currentTabs = untrack(() => loadedTabs);
      loadedTabs = [...currentTabs, tab];
    } catch (cause) {
      if (loadSequence.isCurrent(token)) {
        error = cause instanceof ApiError ? cause.message : 'Не удалось загрузить настройки';
      }
    } finally {
      if (loadSequence.isCurrent(token)) {
        loading = false;
      }
    }
  }

  // Почта отключена — старые данные и кэш больше неактуальны.
  $effect(() => {
    if (mailEnabled) {
      return;
    }

    loadedTabs = [];
    settings = null;
    templates = [];
    queue = [];
    schedules = [];
    managers = [];
  });

  // Невалидный подраздел в URL ведёт на первый доступный.
  $effect(() => {
    if (!router.current.path.startsWith('/settings/mail/') || visibleMailTabs.length === 0) {
      return;
    }

    if (visibleMailTabs.some((item) => item.code === settingsRoute.sub)) {
      return;
    }

    router.navigate(`/settings/mail/${visibleMailTabs[0].code}`, true);
  });

  function selectTemplate(template: EmailTemplate): void {
    templateCode = template.code;
    templateSubject = template.subject;
    templateBody = template.body;
  }

  async function saveSettings(): Promise<void> {
    if (!settings) return;

    busy = true;
    error = '';
    notice = '';

    try {
      settings = await saveEmailSettings({
        host: settings.host,
        port: Number(portInput) || 0,
        encryption: settings.encryption,
        username: settings.username,
        password: password !== '' ? password : undefined,
        from: settings.from,
        from_name: settings.from_name
      });
      password = '';
      notice = 'Настройки сохранены';
    } catch (cause) {
      error = cause instanceof ApiError ? cause.message : 'Не удалось сохранить настройки';
    } finally {
      busy = false;
    }
  }

  async function checkConnection(): Promise<void> {
    busy = true;
    error = '';
    notice = '';

    try {
      await testEmailConnection();
      notice = 'Соединение с SMTP установлено';
    } catch (cause) {
      error = cause instanceof ApiError ? cause.message : 'Не удалось подключиться';
    } finally {
      busy = false;
    }
  }

  async function sendTest(): Promise<void> {
    busy = true;
    error = '';
    notice = '';

    try {
      await sendTestEmail(testTo.trim());
      notice = 'Тестовое письмо отправлено';
    } catch (cause) {
      error = cause instanceof ApiError ? cause.message : 'Не удалось отправить письмо';
    } finally {
      busy = false;
    }
  }

  async function clearQueueAction(): Promise<void> {
    if (!confirm('Очистить очередь отправки? Все записи будут удалены.')) {
      return;
    }

    queueBusy = true;
    error = '';
    notice = '';

    try {
      const result = await clearQueue();
      queue = [];
      notice =
        result.cleared > 0
          ? `Очередь очищена: удалено записей — ${result.cleared}`
          : 'Очередь уже пуста';
    } catch (cause) {
      error = cause instanceof ApiError ? cause.message : 'Не удалось очистить очередь';
    } finally {
      queueBusy = false;
    }
  }

  async function saveCurrentTemplate(): Promise<void> {
    if (!templateCode) return;

    busy = true;
    error = '';
    notice = '';

    try {
      templates = await saveTemplate(templateCode, templateSubject, templateBody);
      notice = 'Шаблон сохранён';
    } catch (cause) {
      error = cause instanceof ApiError ? cause.message : 'Не удалось сохранить шаблон';
    } finally {
      busy = false;
    }
  }

  function resetScheduleForm(): void {
    editingId = null;
    scheduleTitle = '';
    scheduleType = 'summary';
    scheduleFrequency = 'daily';
    scheduleTime = '09:00';
    scheduleDayOfWeek = '1';
    scheduleDayOfMonth = '1';
    scheduleRecipients = [];
    scheduleExtra = '';
    scheduleActive = true;
  }

  function startEdit(schedule: ReportSchedule): void {
    editingId = schedule.id;
    scheduleTitle = schedule.title;
    scheduleType = schedule.report_type;
    scheduleFrequency = schedule.frequency;
    scheduleTime = schedule.time_of_day;
    scheduleDayOfWeek = String(schedule.day_of_week ?? 1);
    scheduleDayOfMonth = String(schedule.day_of_month ?? 1);
    scheduleRecipients = schedule.recipients.map((item: ReportSchedule['recipients'][number]) => item.id);
    scheduleExtra = schedule.extra_emails.join(', ');
    scheduleActive = schedule.is_active;
  }

  async function submitSchedule(): Promise<void> {
    busy = true;
    error = '';
    notice = '';

    try {
      schedules = await saveSchedule(editingId, {
        title: scheduleTitle.trim(),
        report_type: scheduleType,
        frequency: scheduleFrequency,
        time_of_day: scheduleTime,
        day_of_week: scheduleFrequency === 'weekly' ? Number(scheduleDayOfWeek) : null,
        day_of_month: scheduleFrequency === 'monthly' ? Number(scheduleDayOfMonth) : null,
        recipients: scheduleRecipients,
        extra_emails: scheduleExtra
          .split(',')
          .map((item) => item.trim())
          .filter((item) => item !== ''),
        is_active: scheduleActive
      });
      resetScheduleForm();
      notice = 'Расписание сохранено';
    } catch (cause) {
      error = cause instanceof ApiError ? cause.message : 'Не удалось сохранить расписание';
    } finally {
      busy = false;
    }
  }

  async function removeSchedule(id: number): Promise<void> {
    busy = true;
    error = '';

    try {
      await deleteSchedule(id);
      schedules = await listSchedules();
      notice = 'Расписание удалено';
    } catch (cause) {
      error = cause instanceof ApiError ? cause.message : 'Не удалось удалить расписание';
    } finally {
      busy = false;
    }
  }

  async function sendSchedule(id: number): Promise<void> {
    busy = true;
    error = '';
    notice = '';

    try {
      const result = await sendScheduleNow(id);
      schedules = await listSchedules();
      notice = `Отчёт отправлен получателям: ${result.sent}`;
    } catch (cause) {
      error = cause instanceof ApiError ? cause.message : 'Не удалось отправить отчёт';
    } finally {
      busy = false;
    }
  }

  function frequencyLabel(schedule: ReportSchedule): string {
    if (schedule.frequency === 'weekly') return 'еженедельно';
    if (schedule.frequency === 'monthly') return 'ежемесячно';
    return 'ежедневно';
  }
</script>

<SettingsShell
  title="Почта"
  description={activeMailTab?.title}
  actionsLabel="Разделы почты"
>
  {#snippet actions()}
    {#if visibleMailTabs.length > 1}
      <div class="page-menu">
        <ToolbarMenu
          label="Разделы почты"
          triggerLabel="Разделы"
          triggerIcon="mail"
          items={visibleMailTabs.map((item) => ({
            id: item.code,
            label: item.title,
            icon: item.icon,
            radio: true,
            checked: item.code === mailTab,
            onclick: () => router.navigate(`/settings/mail/${item.code}`)
          }))}
          menuAlign="end"
        />
      </div>
    {/if}
  {/snippet}

  {#snippet children()}
    {#if !mailEnabled}
      <div class="card">
        <h2>Почта отключена</h2>
        <p class="hint">Включите почту в разделе «Модули», чтобы управлять настройками SMTP, шаблонами и очередью.</p>
      </div>
    {:else if visibleMailTabs.length === 0}
      <div class="card">
        <h2>Нет доступа</h2>
        <p class="hint">Для вашей роли не настроен доступ к настройкам почты.</p>
      </div>
    {:else if loading}
      <div class="center"><Spinner size={26} /></div>
    {:else if error}
      <div class="alert" role="alert">{error}</div>
    {:else}
      {#if mailTab === 'smtp' && settings}
        <div class="card">
          <h2>SMTP</h2>

          <p class="hint">
            {settings.enabled
              ? 'SMTP настроен — отправка писем доступна.'
              : 'SMTP не настроен — отправка писем недоступна. Заполните параметры и сохраните.'}
          </p>

          <div class="grid">
            <Input label="SMTP-хост" bind:value={settings.host} placeholder="smtp.yandex.ru" />
            <Input label="Порт" type="number" bind:value={portInput} />
            <label class="field">
              <span class="label">Шифрование</span>
              <select bind:value={settings.encryption}>
                <option value="ssl">SSL (465)</option>
                <option value="tls">STARTTLS (587)</option>
                <option value="none">Без шифрования</option>
              </select>
            </label>
            <Input label="Логин" bind:value={settings.username} placeholder="user@yandex.ru" />
            <Input
              label={settings.has_password ? 'Пароль (задан)' : 'Пароль'}
              type="password"
              bind:value={password}
              placeholder={settings.has_password ? 'Оставьте пустым, чтобы не менять' : ''}
              autocomplete="new-password"
            />
            <Input label="Адрес отправителя" bind:value={settings.from} placeholder="user@yandex.ru" />
            <Input label="Имя отправителя" bind:value={settings.from_name} placeholder="CRM" />
          </div>

          <div class="actions">
            <Button loading={busy} onclick={saveSettings}>Сохранить</Button>
            <Button variant="ghost" loading={busy} onclick={checkConnection}>Проверить соединение</Button>
          </div>

          <div class="test">
            <Input label="Тестовое письмо на адрес" bind:value={testTo} placeholder="you@example.com" />
            <Button
              variant="ghost"
              loading={busy}
              disabled={!testTo.trim() || !settings.enabled}
              onclick={sendTest}
            >
              Отправить тест
            </Button>
          </div>

          <p class="hint">
            Письма уходят через очередь: cron-задача <code>php api/bin/cron.php</code> раз в минуту.
          </p>
        </div>
      {/if}

      {#if mailTab === 'templates' && canManageMailSend}
        <div class="card">
          <h2>Шаблоны писем</h2>
          <p class="hint">Подстановки: {'{title}'}, {'{body}'}, {'{request_number}'}, {'{link}'}</p>

          <div class="templates">
            {#each templates as template}
              <button
                type="button"
                class="template-item"
                class:active={template.code === templateCode}
                title={template.code}
                onclick={() => selectTemplate(template)}
              >
                {emailTypeLabel(template.code)}
              </button>
            {/each}
          </div>

          {#if templateCode}
            <Input label="Тема" bind:value={templateSubject} />
            <label class="field">
              <span class="label">Текст письма</span>
              <textarea bind:value={templateBody} rows="8"></textarea>
            </label>
            <div class="actions">
              <Button loading={busy} onclick={saveCurrentTemplate}>Сохранить шаблон</Button>
            </div>
          {/if}
        </div>
      {/if}

      {#if mailTab === 'schedules' && canManageMailSend}
        <div class="card">
          <h2>Расписание отчётов</h2>
          <p class="hint">
            Отчёты отправляются cron-задачей: кому, когда и какой отчёт. Получатели — сотрудники с
            заполненным e-mail.
          </p>

          {#if schedules.length === 0}
            <p class="hint">Расписаний пока нет</p>
          {:else}
            <div class="schedules">
              {#each schedules as schedule (schedule.id)}
                <div class="schedule-row">
                  <div class="s-info">
                    <span class="s-title">{schedule.title}</span>
                    <span class="s-meta">
                      {schedule.report_type === 'managers' ? 'по менеджерам' : 'сводка по заявкам'} ·
                      {frequencyLabel(schedule)} · {schedule.time_of_day} · получатели:
                      {schedule.recipients.map((item: ReportSchedule['recipients'][number]) => item.name).join(', ') || '—'}
                      {schedule.extra_emails.length > 0 ? ', ' + schedule.extra_emails.join(', ') : ''}
                    </span>
                    <span class="s-meta">
                      {schedule.is_active ? 'активно' : 'выключено'}
                      {#if schedule.last_sent_at}
                        · последняя отправка {formatDateTime(schedule.last_sent_at)}
                      {/if}
                    </span>
                  </div>
                  <div class="s-actions">
                    <Button variant="ghost" disabled={busy} onclick={() => startEdit(schedule)}>
                      Изменить
                    </Button>
                    <Button variant="ghost" loading={busy} onclick={() => void sendSchedule(schedule.id)}>
                      Отправить сейчас
                    </Button>
                    <button
                      type="button"
                      class="s-del"
                      disabled={busy}
                      onclick={() => void removeSchedule(schedule.id)}
                    >
                      Удалить
                    </button>
                  </div>
                </div>
              {/each}
            </div>
          {/if}

          <h3>{editingId === null ? 'Новое расписание' : 'Изменение расписания'}</h3>

          <div class="grid">
            <Input label="Название" bind:value={scheduleTitle} placeholder="Утренняя сводка" />

            <label class="field">
              <span class="label">Отчёт</span>
              <select bind:value={scheduleType}>
                <option value="summary">Сводка по заявкам</option>
                <option value="managers">По менеджерам</option>
              </select>
            </label>

            <label class="field">
              <span class="label">Периодичность</span>
              <select bind:value={scheduleFrequency}>
                <option value="daily">Ежедневно</option>
                <option value="weekly">Еженедельно</option>
                <option value="monthly">Ежемесячно</option>
              </select>
            </label>

            <Input label="Время (ЧЧ:ММ)" type="time" bind:value={scheduleTime} />

            {#if scheduleFrequency === 'weekly'}
              <label class="field">
                <span class="label">День недели</span>
                <select bind:value={scheduleDayOfWeek}>
                  <option value="1">Понедельник</option>
                  <option value="2">Вторник</option>
                  <option value="3">Среда</option>
                  <option value="4">Четверг</option>
                  <option value="5">Пятница</option>
                  <option value="6">Суббота</option>
                  <option value="7">Воскресенье</option>
                </select>
              </label>
            {/if}

            {#if scheduleFrequency === 'monthly'}
              <label class="field">
                <span class="label">День месяца</span>
                <select bind:value={scheduleDayOfMonth}>
                  {#each Array.from({ length: 28 }, (_, index) => String(index + 1)) as day}
                    <option value={day}>{day}</option>
                  {/each}
                </select>
              </label>
            {/if}

            <label class="field">
              <span class="label">Получатели (сотрудники)</span>
              <select multiple bind:value={scheduleRecipients} size="4">
                {#each managers as manager}
                  <option value={manager.id}>
                    {manager.name}{manager.email ? ` (${manager.email})` : ''}
                  </option>
                {/each}
              </select>
            </label>

            <Input label="Дополнительные e-mail (через запятую)" bind:value={scheduleExtra} />
          </div>

          <label class="checkbox">
            <input type="checkbox" bind:checked={scheduleActive} />
            Активно
          </label>

          <div class="actions">
            <Button loading={busy} disabled={!scheduleTitle.trim()} onclick={submitSchedule}>
              {editingId === null ? 'Добавить расписание' : 'Сохранить изменения'}
            </Button>
            {#if editingId !== null}
              <Button variant="ghost" onclick={resetScheduleForm}>Отмена</Button>
            {/if}
          </div>
        </div>
      {/if}

      {#if mailTab === 'queue' && canManageMailSend}
        <div class="card">
          <div class="queue-head">
            <div>
              <h2>Очередь отправки</h2>
              <p class="hint">Последние письма и результат отправки. Очистка удаляет все записи очереди.</p>
            </div>
            <Button
              variant="danger"
              loading={queueBusy}
              disabled={queue.length === 0}
              onclick={clearQueueAction}
            >
              Очистить
            </Button>
          </div>
          {#if queue.length === 0}
            <p class="hint">Очередь пуста</p>
          {:else}
            <div class="queue">
              {#each queue as item (item.id)}
                <div class="queue-row">
                  <span class="q-to">{item.to}</span>
                  <span class="q-subject">{item.subject}</span>
                  <span class="q-status" class:failed={item.status === 'failed'} class:pending={item.status === 'pending'}>
                    {queueStatusLabel(item.status)}
                  </span>
                  <span class="q-date">{formatDateTime(item.sent_at ?? item.created_at)}</span>
                </div>
                {#if item.last_error}
                  <div class="q-error">{item.last_error}</div>
                {/if}
              {/each}
            </div>
          {/if}
        </div>
      {/if}
    {/if}
  {/snippet}
</SettingsShell>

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

  .field select,
  .field textarea {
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

  .field textarea {
    height: auto;
    min-height: 120px;
    resize: vertical;
  }

  .field select:focus,
  .field textarea:focus {
    border-color: var(--primary);
    box-shadow: 0 0 0 2px var(--focus-ring);
    outline: none;
  }

  .actions {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-2);
  }

  .test {
    display: flex;
    gap: var(--space-2);
    align-items: center;
    margin-top: var(--space-3);
  }

  .templates {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-2);
    margin-bottom: var(--space-4);
  }

  .template-item {
    padding: 7px 14px;
    border: 1px solid var(--border);
    border-radius: 999px;
    background: var(--surface);
    color: var(--muted);
    font: inherit;
    font-size: 13px;
    cursor: pointer;
    transition: border-color 0.15s ease, color 0.15s ease;
  }

  .template-item:hover {
    border-color: var(--primary-border);
    color: var(--primary);
  }

  .template-item.active {
    border-color: var(--primary);
    color: var(--primary);
    font-weight: 500;
  }

  .schedules {
    margin-bottom: var(--space-4);
  }

  .schedule-row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-3);
    padding: var(--space-3);
    border: 1px solid var(--border-secondary);
    border-radius: var(--radius-sm);
    background: var(--fill-tertiary);
    margin-bottom: var(--space-2);
  }

  .s-info {
    display: flex;
    flex-direction: column;
    gap: 4px;
    min-width: 0;
    flex: 1;
  }

  .s-title {
    font-weight: 600;
    color: var(--text);
  }

  .s-meta {
    color: var(--text-description);
    font-size: 12px;
    line-height: 1.4;
  }

  .s-actions {
    display: flex;
    gap: var(--space-2);
    flex-wrap: wrap;
  }

  .s-del {
    padding: 4px 10px;
    border: 1px solid var(--error-border);
    border-radius: var(--radius-sm);
    background: var(--error-bg);
    color: var(--error-text);
    font: inherit;
    font-size: 12px;
    cursor: pointer;
  }

  .s-del:hover:not(:disabled) {
    opacity: 0.8;
  }

  .s-del:disabled {
    opacity: 0.5;
    cursor: not-allowed;
  }

  .queue-head {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-3);
    margin-bottom: var(--space-4);
  }

  .queue {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
  }

  .queue-row {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-3);
    padding: var(--space-3);
    border: 1px solid var(--border-secondary);
    border-radius: var(--radius-sm);
    background: var(--fill-tertiary);
  }

  .q-to {
    flex: 1 1 200px;
    font-weight: 500;
  }

  .q-subject {
    flex: 2 1 200px;
    color: var(--text-description);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .q-status {
    padding: 2px 8px;
    border-radius: 999px;
    font-size: 12px;
    font-weight: 500;
  }

  .q-status.pending {
    background: var(--warning-bg);
    color: var(--warning-text);
  }

  .q-status.failed {
    background: var(--error-bg);
    color: var(--error-text);
  }

  .q-status:not(.pending):not(.failed) {
    background: var(--success-bg);
    color: var(--success-text);
  }

  .q-date {
    color: var(--muted);
    font-size: 12px;
    white-space: nowrap;
  }

  .q-error {
    margin-top: 4px;
    color: var(--error-text);
    font-size: 12px;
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