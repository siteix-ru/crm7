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
  import {
    type EmailSettings,
    type EmailTemplate,
    type EmailQueueItem,
    type ReportSchedule,
    type ManagerItem
  } from '../../lib/api/types';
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
  import Modal from '../../lib/components/ui/Modal.svelte';
  import MultiSelect from '../../lib/components/ui/MultiSelect.svelte';
  import LogoLoader from '../../lib/components/ui/LogoLoader.svelte';

  type MailTab = 'smtp' | 'templates' | 'schedules' | 'queue';
  type QueueFilter = 'all' | 'pending' | 'failed' | 'sent';

  const mailTabs: { code: MailTab; title: string; icon: string }[] = [
    { code: 'smtp', title: 'SMTP', icon: 'mail' },
    { code: 'templates', title: 'Шаблоны писем', icon: 'requests' },
    { code: 'schedules', title: 'Расписание отчётов', icon: 'calendar' },
    { code: 'queue', title: 'Очередь отправки', icon: 'send' }
  ];

  const placeholders = ['{title}', '{body}', '{request_number}', '{link}'];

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
  let loadError = $state('');
  let actionError = $state('');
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
  let scheduleRecipients = $state<string[]>([]);
  let scheduleExtra = $state('');
  let scheduleActive = $state(true);
  let scheduleModalOpen = $state(false);
  let queueFilter = $state<QueueFilter>('all');

  // Снимки значений нужны только для индикатора несохранённых изменений.
  function smtpSnapshot(): string {
    return JSON.stringify({
      host: settings?.host ?? '',
      port: portInput,
      encryption: settings?.encryption ?? 'ssl',
      username: settings?.username ?? '',
      from: settings?.from ?? '',
      from_name: settings?.from_name ?? ''
    });
  }

  function templateSnapshot(): string {
    return JSON.stringify({ code: templateCode, subject: templateSubject, body: templateBody });
  }

  function scheduleSnapshot(): string {
    return JSON.stringify({
      title: scheduleTitle,
      reportType: scheduleType,
      frequency: scheduleFrequency,
      time: scheduleTime,
      dayOfWeek: scheduleDayOfWeek,
      dayOfMonth: scheduleDayOfMonth,
      recipients: scheduleRecipients,
      extra: scheduleExtra,
      active: scheduleActive
    });
  }

  let smtpBaseline = $state('');
  let templateBaseline = $state('');
  let scheduleBaseline = $state(scheduleSnapshot());

  const queueFilters: { code: QueueFilter; label: string }[] = [
    { code: 'all', label: 'Все' },
    { code: 'pending', label: 'В очереди' },
    { code: 'sent', label: 'Отправлено' },
    { code: 'failed', label: 'Ошибки' }
  ];

  const smtpDirty = $derived(settings !== null && smtpSnapshot() !== smtpBaseline);
  const templateDirty = $derived(templateCode !== '' && templateSnapshot() !== templateBaseline);
  const scheduleDirty = $derived(scheduleSnapshot() !== scheduleBaseline);

  const portValid = $derived(
    /^\d+$/.test(portInput) && Number(portInput) > 0 && Number(portInput) <= 65535
  );
  const fromValid = $derived(
    (settings?.from ?? '') === '' || /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(settings?.from ?? '')
  );
  const testToValid = $derived(
    /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(testTo.trim())
  );

  const managerOptions = $derived(
    managers.map((manager) => ({
      value: String(manager.id),
      label: manager.email ? `${manager.name} (${manager.email})` : manager.name
    }))
  );

  const filteredQueue = $derived(
    queue.filter((item) => {
      if (queueFilter === 'all') return true;
      if (queueFilter === 'pending') {
        return item.status === 'pending' || item.status === 'processing';
      }
      return item.status === queueFilter;
    })
  );

  const smtpStatus = $derived(
    settings === null ? 'SMTP не загружен' : settings.enabled ? 'SMTP настроен' : 'SMTP не настроен'
  );

  const mailDescription = $derived.by(() => {
    if (mailTab === 'smtp') return smtpStatus;
    if (mailTab === 'queue') {
      return queue.length > 0 ? `Писем в очереди: ${queue.length}` : 'Очередь пуста';
    }
    return activeMailTab?.title ?? '';
  });

  const statusChip = $derived.by(() => {
    if (mailTab === 'smtp' && settings) {
      return { text: smtpStatus, ok: settings.enabled };
    }
    if (mailTab === 'queue') {
      const failed = queue.filter((item) => item.status === 'failed').length;
      if (failed > 0) return { text: `Ошибок: ${failed}`, ok: false };
      return { text: `В очереди: ${queue.length}`, ok: queue.length === 0 };
    }
    return null;
  });

  // Каждый подраздел грузит только свои данные и только один раз.
  // untrack нужен, чтобы Effect следил лишь за active tab, а не за самими данными.
  $effect(() => {
    const tab = mailTab;
    actionError = '';
    notice = '';
    scheduleModalOpen = false;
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
    loadError = '';

    try {
      if (tab === 'smtp') {
        settings = await getEmailSettings();
        portInput = String(settings.port);
        smtpBaseline = smtpSnapshot();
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
        loadError = cause instanceof ApiError ? cause.message : 'Не удалось загрузить настройки';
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

  function beginAction(): void {
    busy = true;
    actionError = '';
    notice = '';
  }

  function failAction(cause: unknown, fallback: string): void {
    actionError = cause instanceof ApiError ? cause.message : fallback;
  }

  function selectTemplate(template: EmailTemplate): void {
    templateCode = template.code;
    templateSubject = template.subject;
    templateBody = template.body;
    templateBaseline = templateSnapshot();
  }

  function insertPlaceholder(target: 'subject' | 'body', token: string): void {
    if (target === 'subject') {
      templateSubject = `${templateSubject}${token}`;
    } else {
      templateBody = `${templateBody}${token}`;
    }
  }

  async function saveSettings(): Promise<void> {
    if (!settings || !portValid || !fromValid) return;

    beginAction();

    try {
      settings = await saveEmailSettings({
        host: settings.host,
        port: Number(portInput),
        encryption: settings.encryption,
        username: settings.username,
        password: password !== '' ? password : undefined,
        from: settings.from,
        from_name: settings.from_name
      });
      password = '';
      smtpBaseline = smtpSnapshot();
      notice = 'Настройки сохранены';
    } catch (cause) {
      failAction(cause, 'Не удалось сохранить настройки');
    } finally {
      busy = false;
    }
  }

  async function checkConnection(): Promise<void> {
    beginAction();

    try {
      await testEmailConnection();
      notice = 'Соединение с SMTP установлено';
    } catch (cause) {
      failAction(cause, 'Не удалось подключиться');
    } finally {
      busy = false;
    }
  }

  async function sendTest(): Promise<void> {
    if (!testToValid) return;

    beginAction();

    try {
      await sendTestEmail(testTo.trim());
      notice = 'Тестовое письмо отправлено';
    } catch (cause) {
      failAction(cause, 'Не удалось отправить письмо');
    } finally {
      busy = false;
    }
  }

  async function clearQueueAction(): Promise<void> {
    if (!confirm('Очистить очередь отправки? Все записи будут удалены.')) {
      return;
    }

    queueBusy = true;
    actionError = '';
    notice = '';

    try {
      const result = await clearQueue();
      queue = [];
      notice =
        result.cleared > 0
          ? `Очередь очищена: удалено записей — ${result.cleared}`
          : 'Очередь уже пуста';
    } catch (cause) {
      failAction(cause, 'Не удалось очистить очередь');
    } finally {
      queueBusy = false;
    }
  }

  async function refreshQueue(): Promise<void> {
    queueBusy = true;
    actionError = '';

    try {
      queue = await listQueue();
    } catch (cause) {
      failAction(cause, 'Не удалось обновить очередь');
    } finally {
      queueBusy = false;
    }
  }

  async function copyQueueError(text: string): Promise<void> {
    try {
      await navigator.clipboard.writeText(text);
      notice = 'Текст ошибки скопирован';
    } catch {
      actionError = 'Не удалось скопировать текст ошибки';
    }
  }

  async function saveCurrentTemplate(): Promise<void> {
    if (!templateCode) return;

    beginAction();

    try {
      templates = await saveTemplate(templateCode, templateSubject, templateBody);
      const saved = templates.find((item) => item.code === templateCode);
      if (saved) {
        templateBaseline = JSON.stringify({ code: saved.code, subject: saved.subject, body: saved.body });
      }
      notice = 'Шаблон сохранён';
    } catch (cause) {
      failAction(cause, 'Не удалось сохранить шаблон');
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
    scheduleBaseline = scheduleSnapshot();
  }

  function openNewSchedule(): void {
    resetScheduleForm();
    actionError = '';
    scheduleModalOpen = true;
  }

  function startEdit(schedule: ReportSchedule): void {
    editingId = schedule.id;
    scheduleTitle = schedule.title;
    scheduleType = schedule.report_type;
    scheduleFrequency = schedule.frequency;
    scheduleTime = schedule.time_of_day;
    scheduleDayOfWeek = String(schedule.day_of_week ?? 1);
    scheduleDayOfMonth = String(schedule.day_of_month ?? 1);
    scheduleRecipients = schedule.recipients.map(
      (item: ReportSchedule['recipients'][number]) => String(item.id)
    );
    scheduleExtra = schedule.extra_emails.join(', ');
    scheduleActive = schedule.is_active;
    scheduleBaseline = scheduleSnapshot();
    actionError = '';
    scheduleModalOpen = true;
  }

  function closeScheduleModal(): void {
    scheduleModalOpen = false;
    resetScheduleForm();
  }

  async function submitSchedule(): Promise<void> {
    beginAction();

    try {
      schedules = await saveSchedule(editingId, {
        title: scheduleTitle.trim(),
        report_type: scheduleType,
        frequency: scheduleFrequency,
        time_of_day: scheduleTime,
        day_of_week: scheduleFrequency === 'weekly' ? Number(scheduleDayOfWeek) : null,
        day_of_month: scheduleFrequency === 'monthly' ? Number(scheduleDayOfMonth) : null,
        recipients: scheduleRecipients.map(Number),
        extra_emails: scheduleExtra
          .split(',')
          .map((item) => item.trim())
          .filter((item) => item !== ''),
        is_active: scheduleActive
      });
      closeScheduleModal();
      notice = 'Расписание сохранено';
    } catch (cause) {
      failAction(cause, 'Не удалось сохранить расписание');
    } finally {
      busy = false;
    }
  }

  async function removeSchedule(id: number): Promise<void> {
    if (!confirm('Удалить это расписание? Отчёт больше не будет отправляться.')) {
      return;
    }

    beginAction();

    try {
      await deleteSchedule(id);
      schedules = await listSchedules();
      notice = 'Расписание удалено';
    } catch (cause) {
      failAction(cause, 'Не удалось удалить расписание');
    } finally {
      busy = false;
    }
  }

  async function sendSchedule(id: number): Promise<void> {
    beginAction();

    try {
      const result = await sendScheduleNow(id);
      schedules = await listSchedules();
      notice = `Отчёт отправлен получателям: ${result.sent}`;
    } catch (cause) {
      failAction(cause, 'Не удалось отправить отчёт');
    } finally {
      busy = false;
    }
  }

  function frequencyLabel(schedule: ReportSchedule): string {
    if (schedule.frequency === 'weekly') return 'еженедельно';
    if (schedule.frequency === 'monthly') return 'ежемесячно';
    return 'ежедневно';
  }

  function retryLoad(): void {
    loadError = '';
    void loadDataForTab(mailTab);
  }
</script>

<SettingsShell
  title="Почта"
  description={mailDescription}
  actionsLabel="Разделы почты"
>
  {#snippet actions()}
    {#if visibleMailTabs.length > 1}
      <div class="page-menu">
        <ToolbarMenu
          label="Разделы почты"
          triggerLabel={activeMailTab?.title ?? 'Разделы'}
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

  {#snippet meta()}
    {#if statusChip}
      <span class="status-chip" class:ok={statusChip.ok}>{statusChip.text}</span>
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
      <div class="center"><LogoLoader size={30} label="Загружаем данные…" /></div>
    {:else if loadError}
      <div class="alert" role="alert">
        <span>{loadError}</span>
        <Button variant="ghost" onclick={retryLoad}>Повторить</Button>
      </div>
    {:else}
      {#if notice}
        <div class="notice" role="status" aria-live="polite">{notice}</div>
      {/if}
      {#if actionError}
        <div class="alert" role="alert">{actionError}</div>
      {/if}

      {#if mailTab === 'smtp' && settings}
        <div class="card">
          <div class="card-head">
            <h2>SMTP</h2>
            {#if smtpDirty}<span class="dirty">Несохранённые изменения</span>{/if}
          </div>

          <div class="groups">
            <section class="group">
              <h3>Подключение</h3>
              <div class="grid">
                <Input label="SMTP-хост" bind:value={settings.host} placeholder="smtp.yandex.ru" />
                <Input
                  label="Порт"
                  type="number"
                  inputmode="numeric"
                  min="1"
                  max="65535"
                  bind:value={portInput}
                  error={portValid ? '' : 'Порт от 1 до 65535'}
                />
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
              </div>
              <div class="actions">
                <Button loading={busy} disabled={!portValid || !settings.host.trim()} onclick={() => void saveSettings()}>
                  Сохранить
                </Button>
                <Button
                  variant="ghost"
                  loading={busy}
                  disabled={!portValid || !settings.host.trim()}
                  onclick={() => void checkConnection()}
                >
                  Проверить соединение
                </Button>
              </div>
            </section>

            <section class="group">
              <h3>Отправитель</h3>
              <div class="grid">
                <Input
                  label="Адрес отправителя"
                  bind:value={settings.from}
                  placeholder="user@yandex.ru"
                  error={fromValid ? '' : 'Введите корректный e-mail'}
                />
                <Input label="Имя отправителя" bind:value={settings.from_name} placeholder="CRM" />
              </div>
              <p class="hint">
                Письма уходят через очередь: cron-задача <code>php api/bin/cron.php</code> раз в минуту.
              </p>
            </section>

            <section class="group group-wide">
              <h3>Проверка отправки</h3>
              <div class="test">
                <Input
                  label="Тестовое письмо на адрес"
                  bind:value={testTo}
                  placeholder="you@example.com"
                  error={testTo.trim() === '' || testToValid ? '' : 'Введите корректный e-mail'}
                />
                <Button
                  variant="ghost"
                  loading={busy}
                  disabled={!testToValid || !settings.enabled}
                  onclick={() => void sendTest()}
                >
                  Отправить тест
                </Button>
              </div>
            </section>
          </div>
        </div>
      {/if}

      {#if mailTab === 'templates' && canManageMailSend}
        <div class="card">
          <div class="card-head">
            <h2>Шаблоны писем</h2>
            {#if templateDirty}<span class="dirty">Несохранённые изменения</span>{/if}
          </div>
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
            <div class="template-editor">
              <div class="editor-field">
                <Input label="Тема" bind:value={templateSubject} />
                <div class="placeholders">
                  {#each placeholders as token}
                    <button type="button" onclick={() => insertPlaceholder('subject', token)}>{token}</button>
                  {/each}
                </div>
              </div>
              <label class="field">
                <span class="label">Текст письма</span>
                <textarea bind:value={templateBody} rows="8"></textarea>
              </label>
              <div class="placeholders">
                {#each placeholders as token}
                  <button type="button" onclick={() => insertPlaceholder('body', token)}>{token}</button>
                {/each}
              </div>
              <div class="actions">
                <Button loading={busy} disabled={!templateDirty} onclick={() => void saveCurrentTemplate()}>
                  Сохранить шаблон
                </Button>
              </div>
            </div>
          {/if}
        </div>
      {/if}

      {#if mailTab === 'schedules' && canManageMailSend}
        <div class="card">
          <div class="card-head">
            <h2>Расписание отчётов</h2>
            <Button variant="ghost" onclick={openNewSchedule}>Новое расписание</Button>
          </div>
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
                      {frequencyLabel(schedule)} · {schedule.time_of_day}
                    </span>
                    <span class="s-meta">
                      получатели:
                      {schedule.recipients.map((item: ReportSchedule['recipients'][number]) => item.name).join(', ') || '—'}
                      {schedule.extra_emails.length > 0 ? ', ' + schedule.extra_emails.join(', ') : ''}
                    </span>
                    <span class="s-meta">
                      <span class="s-chip" class:off={!schedule.is_active}>
                        {schedule.is_active ? 'активно' : 'выключено'}
                      </span>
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
        </div>
      {/if}

      {#if mailTab === 'queue' && canManageMailSend}
        <div class="card">
          <div class="queue-head">
            <div>
              <h2>Очередь отправки</h2>
              <p class="hint">Последние письма и результат отправки. Очистка удаляет все записи очереди.</p>
            </div>
            <div class="queue-actions">
              <Button variant="ghost" loading={queueBusy} onclick={() => void refreshQueue()}>
                Обновить
              </Button>
              <Button
                variant="danger"
                loading={queueBusy}
                disabled={queue.length === 0}
                onclick={() => void clearQueueAction()}
              >
                Очистить
              </Button>
            </div>
          </div>

          {#if queue.length > 0}
            <div class="filters" role="group" aria-label="Фильтр по статусу">
              {#each queueFilters as filter}
                <button
                  type="button"
                  class:active={queueFilter === filter.code}
                  onclick={() => (queueFilter = filter.code)}
                >
                  {filter.label}
                </button>
              {/each}
            </div>
          {/if}

          {#if filteredQueue.length === 0}
            <p class="hint">
              {queue.length === 0
                ? 'Очередь пуста — письма появятся здесь после отправки.'
                : 'По выбранному статусу писем нет.'}
            </p>
          {:else}
            <div class="queue">
              {#each filteredQueue as item (item.id)}
                <div class="queue-row">
                  <span class="q-to">{item.to}</span>
                  <span class="q-subject">{item.subject}</span>
                  <span
                    class="q-status"
                    class:failed={item.status === 'failed'}
                    class:pending={item.status === 'pending' || item.status === 'processing'}
                  >
                    {queueStatusLabel(item.status)}
                  </span>
                  <span class="q-date">{formatDateTime(item.sent_at ?? item.created_at)}</span>
                  {#if item.last_error}
                    <div class="q-error">
                      <span>{item.last_error}</span>
                      <button type="button" onclick={() => void copyQueueError(item.last_error ?? '')}>
                        Копировать
                      </button>
                    </div>
                  {/if}
                </div>
              {/each}
            </div>
          {/if}
        </div>
      {/if}
    {/if}
  {/snippet}
</SettingsShell>

<Modal
  open={scheduleModalOpen}
  title={editingId === null ? 'Новое расписание' : 'Изменение расписания'}
  label="Форма расписания отчёта"
  size="lg"
  onclose={closeScheduleModal}
>
  <div class="modal-grid">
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

    <div class="modal-wide">
      <MultiSelect
        label="Получатели (сотрудники)"
        options={managerOptions}
        bind:values={scheduleRecipients}
        allLabel="Все сотрудники"
        emptyValuesLabel="Выберите сотрудников"
        showCount
      />
    </div>

    <div class="modal-wide">
      <Input label="Дополнительные e-mail (через запятую)" bind:value={scheduleExtra} />
    </div>

    <label class="checkbox modal-wide">
      <input type="checkbox" bind:checked={scheduleActive} />
      Активно
    </label>
  </div>

  <div class="modal-actions">
    <Button variant="ghost" onclick={closeScheduleModal}>Отмена</Button>
    <Button
      loading={busy}
      disabled={!scheduleTitle.trim() || !scheduleDirty}
      onclick={() => void submitSchedule()}
    >
      {editingId === null ? 'Добавить расписание' : 'Сохранить изменения'}
    </Button>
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
  .dirty,
  .s-chip {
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

  .status-chip.ok,
  .s-chip:not(.off) {
    background: var(--success-bg);
    color: var(--success-text);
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

  .card-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: var(--space-2);
    margin-bottom: var(--space-4);
  }

  .card-head h2 {
    margin: 0;
  }

  .groups {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: var(--space-5);
    max-width: 960px;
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
    text-transform: uppercase;
    letter-spacing: 0.04em;
  }

  .group-wide {
    grid-column: 1 / -1;
  }

  .grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 180px), 1fr));
    gap: var(--space-3);
  }

  .field {
    display: flex;
    flex-direction: column;
    gap: 4px;
    color: var(--text-description);
    font-size: 13px;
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
    min-height: 140px;
    padding: 8px 10px;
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
    align-items: flex-end;
    flex-wrap: wrap;
  }

  .test :global(.field) {
    flex: 1 1 260px;
  }

  .templates {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 170px), 1fr));
    gap: var(--space-2);
    margin-bottom: var(--space-4);
  }

  .template-item {
    min-height: 40px;
    padding: 7px 14px;
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    background: var(--surface);
    color: var(--muted);
    font: inherit;
    font-size: 13px;
    text-align: left;
    cursor: pointer;
    transition: border-color 0.15s ease, color 0.15s ease;
  }

  .template-item:hover {
    border-color: var(--primary-border);
    color: var(--primary);
  }

  .template-item.active {
    border-color: var(--primary);
    background: var(--primary-bg);
    color: var(--primary);
    font-weight: 500;
  }

  .template-editor {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
  }

  .editor-field {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
  }

  .placeholders {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-1);
  }

  .placeholders button {
    min-height: 28px;
    padding: 2px 8px;
    border: 1px solid var(--border);
    border-radius: var(--radius-xs);
    background: var(--fill-tertiary);
    color: var(--primary);
    font: inherit;
    font-size: 12px;
    cursor: pointer;
  }

  .placeholders button:hover {
    border-color: var(--primary-border);
  }

  .schedules {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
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
  }

  .s-info {
    display: flex;
    flex-direction: column;
    gap: 4px;
    min-width: 0;
    flex: 1 1 320px;
  }

  .s-title {
    font-weight: 600;
    color: var(--text);
  }

  .s-meta {
    color: var(--text-description);
    font-size: 12px;
    line-height: 1.5;
    overflow-wrap: anywhere;
  }

  .s-meta .s-chip {
    min-height: 20px;
    padding: 1px 8px;
    font-size: 11px;
  }

  .s-actions {
    display: flex;
    gap: var(--space-2);
    flex-wrap: wrap;
  }

  .s-del {
    min-height: var(--control-height);
    padding: 4px 10px;
    border: 1px solid var(--error-border);
    border-radius: var(--radius-sm);
    background: var(--error-bg);
    color: var(--error-text);
    font: inherit;
    font-size: 13px;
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
    align-items: flex-start;
    justify-content: space-between;
    gap: var(--space-3);
    margin-bottom: var(--space-3);
  }

  .queue-head h2 {
    margin: 0 0 var(--space-1);
  }

  .queue-actions {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-2);
  }

  .filters {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-2);
    margin-bottom: var(--space-3);
  }

  .filters button {
    min-height: 32px;
    padding: 4px 12px;
    border: 1px solid var(--border);
    border-radius: 999px;
    background: var(--surface);
    color: var(--muted);
    font: inherit;
    font-size: 12px;
    cursor: pointer;
  }

  .filters button.active {
    border-color: var(--primary);
    background: var(--primary-bg);
    color: var(--primary);
    font-weight: 500;
  }

  .queue {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
  }

  .queue-row {
    display: grid;
    grid-template-columns: minmax(0, 1.1fr) minmax(0, 2fr) auto auto;
    align-items: center;
    gap: var(--space-3);
    padding: var(--space-3);
    border: 1px solid var(--border-secondary);
    border-radius: var(--radius-sm);
    background: var(--fill-tertiary);
  }

  .q-to {
    font-weight: 500;
    overflow-wrap: anywhere;
  }

  .q-subject {
    color: var(--text-description);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .q-status {
    padding: 2px 10px;
    border-radius: 999px;
    background: var(--success-bg);
    color: var(--success-text);
    font-size: 12px;
    font-weight: 500;
    white-space: nowrap;
  }

  .q-status.pending {
    background: var(--warning-bg);
    color: var(--warning-text);
  }

  .q-status.failed {
    background: var(--error-bg);
    color: var(--error-text);
  }

  .q-date {
    color: var(--muted);
    font-size: 12px;
    white-space: nowrap;
  }

  .q-error {
    grid-column: 1 / -1;
    display: flex;
    align-items: flex-start;
    gap: var(--space-2);
    color: var(--error-text);
    font-size: 12px;
    overflow-wrap: anywhere;
  }

  .q-error button {
    flex: 0 0 auto;
    min-height: 28px;
    padding: 2px 8px;
    border: 1px solid currentColor;
    border-radius: var(--radius-xs);
    background: transparent;
    color: inherit;
    font: inherit;
    font-size: 12px;
    cursor: pointer;
  }

  .checkbox {
    display: flex;
    align-items: center;
    gap: 8px;
    min-height: 40px;
    font-size: 13px;
    color: var(--text);
    cursor: pointer;
  }

  .modal-grid {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: var(--space-3);
  }

  .modal-wide {
    grid-column: 1 / -1;
  }

  .modal-actions {
    display: flex;
    justify-content: flex-end;
    gap: var(--space-2);
  }

  @media (max-width: 900px) {
    .groups {
      grid-template-columns: 1fr;
    }

    .group-wide {
      grid-column: auto;
    }

    .queue-row {
      grid-template-columns: minmax(0, 1fr) auto;
    }

    .q-subject {
      grid-column: 1 / -1;
      grid-row: 2;
    }
  }

  @media (max-width: 720px) {
    .card {
      padding-bottom: var(--space-6);
    }

    .modal-grid {
      grid-template-columns: 1fr;
    }

    .modal-wide {
      grid-column: auto;
    }
  }

  @media (max-width: 480px) {
    .templates {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }

    .template-item {
      font-size: 12px;
    }

    .queue-row {
      grid-template-columns: 1fr;
    }

    .q-subject {
      grid-column: auto;
      grid-row: auto;
    }

    .queue-actions,
    .s-actions {
      width: 100%;
    }

    .queue-actions :global(button),
    .s-actions :global(button) {
      flex: 1 1 auto;
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .template-item {
      transition: none;
    }
  }
</style>
