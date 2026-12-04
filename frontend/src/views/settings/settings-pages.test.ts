// @ts-ignore — test-only Node API, not part of the browser bundle
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const mail = readFileSync(new URL('./SettingsMail.svelte', import.meta.url), 'utf8');
const modules = readFileSync(new URL('./SettingsModules.svelte', import.meta.url), 'utf8');
const messengers = readFileSync(new URL('./SettingsMessengers.svelte', import.meta.url), 'utf8');
const updates = readFileSync(new URL('./SettingsUpdates.svelte', import.meta.url), 'utf8');
const database = readFileSync(new URL('./SettingsDatabase.svelte', import.meta.url), 'utf8');
const docsPage = readFileSync(new URL('./SettingsDocs.svelte', import.meta.url), 'utf8');
const editor = readFileSync(
  new URL('../../lib/components/settings/LegalDocumentsEditor.svelte', import.meta.url),
  'utf8'
);
const audit = readFileSync(new URL('../AdminAudit.svelte', import.meta.url), 'utf8');
const shell = readFileSync(
  new URL('../../lib/components/settings/SettingsShell.svelte', import.meta.url),
  'utf8'
);

describe('SettingsMail data loading', () => {
  it('loads data only for the active subsection and caches loaded tabs', () => {
    expect(mail).toContain('const tab = mailTab;');
    expect(mail).toContain('loadedTabs.includes(tab)');
    expect(mail).toContain("tab === 'smtp'");
    expect(mail).toContain("tab === 'templates'");
    expect(mail).toContain("tab === 'schedules'");
    expect(mail).toContain("tab === 'queue'");
    expect(mail).toContain('loadedTabs = [...currentTabs, tab]');
  });

  it('no longer refetches every mail dataset in one pass', () => {
    expect(mail).not.toContain('templates = await listTemplates();\n        queue = await listQueue();');
    expect(mail).not.toContain('queue = await listQueue();\n        schedules = await listSchedules();');
  });

  it('normalizes an invalid subsection in the URL', () => {
    expect(mail).toContain('router.navigate(`/settings/mail/${visibleMailTabs[0].code}`, true)');
  });

  it('shows action results without replacing the form', () => {
    expect(mail).toContain('let loadError = $state(\'\');');
    expect(mail).toContain('let actionError = $state(\'\');');
    expect(mail).toContain('{:else if loadError}');
    expect(mail).toContain('role="status" aria-live="polite"');
    expect(mail).toContain('{actionError}');
    expect(mail).toContain('function retryLoad()');
  });

  it('marks unsaved changes in the editor', () => {
    expect(mail).toContain('const smtpDirty = $derived(');
    expect(mail).toContain('const templateDirty = $derived(');
    expect(mail).toContain('const scheduleDirty = $derived(');
    expect(mail).toContain('Несохранённые изменения');
  });

  it('uses a project multiselect for schedule recipients', () => {
    expect(mail).toContain('import MultiSelect from');
    expect(mail).toContain('<MultiSelect');
    expect(mail).not.toContain('<select multiple');
  });

  it('keeps the schedule form in a modal', () => {
    expect(mail).toContain('import Modal from');
    expect(mail).toContain('<Modal');
    expect(mail).toContain('scheduleModalOpen');
  });

  it('offers queue refresh, filters and adaptive rows', () => {
    expect(mail).toContain('async function refreshQueue()');
    expect(mail).toContain('type QueueFilter =');
    expect(mail).toContain('class="filters"');
    expect(mail).toContain('copyQueueError');
    expect(mail).toMatch(/@media \(max-width: 480px\)[\s\S]*?\.queue-row \{\s*grid-template-columns: 1fr;/);
  });
});

describe('SettingsModules routing', () => {
  it('normalizes an unknown module code in the URL', () => {
    expect(modules).toContain(
      'router.navigate(`/settings/modules/${encodeURIComponent(moduleItems[0].code)}`, true)'
    );
  });

  it('waits for the module list before normalizing', () => {
    expect(modules).toContain('if (modulesLoading || moduleItems.length === 0)');
  });

  it('passes roles from the modules API into the settings form', () => {
    expect(modules).toContain('let roleItems = $state<ModuleRole[]>([]);');
    expect(modules).toContain('roleItems = data.roles;');
    expect(modules).toContain('roles={roleItems}');
    expect(modules).not.toContain('roles={[]}');
  });

  it('passes the full module list into the form so role access can be saved', () => {
    expect(modules).toContain('modules={moduleItems}');
    expect(modules).toMatch(/\{#key moduleCode\}[\s\S]*?<ModuleSettings/);
  });

  it('places the module picker in the right-side actions region', () => {
    expect(modules).toContain('{#snippet actions()}');
    expect(modules).not.toContain('{#snippet leading()}');
    expect(modules).toContain('<div class="page-menu">');
    expect(modules).toContain('menuAlign="end"');
  });

  it('collapses the picker label on narrow screens', () => {
    expect(modules).toMatch(
      /@media \(max-width: 480px\)[\s\S]*?\.page-menu :global\(\.trigger-label\) \{\s*display: none;/
    );
  });
});

describe('Settings header controls', () => {
  it('places the mail section picker in the right-side actions region', () => {
    expect(mail).toContain('{#snippet actions()}');
    expect(mail).not.toContain('{#snippet leading()}');
    expect(mail).toContain('<div class="page-menu">');
    expect(mail).toContain("triggerLabel={activeMailTab?.title ?? 'Разделы'}");
    expect(mail).toContain('menuAlign="end"');
  });

  it('collapses the mail picker label on narrow screens', () => {
    expect(mail).toMatch(
      /@media \(max-width: 480px\)[\s\S]*?\.page-menu :global\(\.trigger-label\) \{\s*display: none;/
    );
  });

  it('keeps a single control in the messenger header', () => {
    expect(messengers).toContain('{#snippet actions()}');
    expect(messengers).not.toContain('{#snippet leading()}');
    expect(messengers).toContain('<div class="page-menu">');
    // Данные канала и так перечитываются после каждого действия — отдельная кнопка не нужна.
    expect(messengers).not.toContain('onclick={() => void refresh()}');
    expect(messengers).not.toContain('Обновить');
  });

  it('aligns the legal document picker to the right', () => {
    expect(editor).toContain('<div class="doc-menu">');
    expect(editor).toContain('justify-content: flex-end');
    expect(editor).toContain('menuAlign="end"');
    expect(editor).toContain('void loadDocs();');
    expect(editor).not.toContain('onMountCallback');
    expect(editor).toMatch(
      /@media \(max-width: 480px\)[\s\S]*?\.doc-menu :global\(\.trigger-label\) \{\s*display: none;/
    );
  });

  it('keeps the audit menu in the right-side actions region', () => {
    expect(audit).toContain('{#snippet actions()}');
    expect(audit).not.toContain('{#snippet leading()}');
    expect(audit).toContain('<ToolbarMenu');
  });
});

describe('SettingsMessengers actions', () => {
  it('keeps action failures from replacing the channel forms', () => {
    expect(messengers).toContain("let loadError = $state('');");
    expect(messengers).toContain("let actionError = $state('');");
    expect(messengers).toContain('{:else if loadError}');
    expect(messengers).toContain('{actionError}');
    expect(messengers).toContain('role="status" aria-live="polite"');
  });

  it('tracks a busy action per channel instead of one global flag', () => {
    expect(messengers).toContain('let busyAction = $state<Record<string, ChannelAction');
    expect(messengers).toContain("busyAction[activeChannel.channel] ?? ''");
    expect(messengers).not.toContain('let busy = $state(false);');
  });

  it('edits a draft and marks unsaved changes', () => {
    expect(messengers).toContain('bind:checked={drafts[activeChannel.channel].enabled}');
    expect(messengers).toContain('bind:value={drafts[activeChannel.channel].token}');
    expect(messengers).toContain('function isDirty(');
    expect(messengers).toContain('Несохранённые изменения');
  });

  it('requires an HTTPS webhook address and suggests the local endpoint', () => {
    expect(messengers).toContain("url.startsWith('https://')");
    expect(messengers).toContain('function webhookEndpoint(');
    expect(messengers).toContain('useOwnEndpoint');
  });

  it('confirms token removal in a modal instead of window.confirm', () => {
    expect(messengers).toContain('<Modal');
    expect(messengers).not.toContain('window.confirm');
  });

  it('translates stored provider error codes', () => {
    expect(messengers).toContain('const ERROR_TEXT');
    expect(messengers).toContain('token_missing');
    expect(messengers).toContain('function errorText(');
  });

  it('shows channel facts instead of one run-on sentence', () => {
    expect(messengers).toContain('<dl class="facts">');
    expect(messengers).not.toContain('Токен: {channel.has_token');
  });
});

describe('Settings shell cards', () => {
  it('gives settings cards a shared container', () => {
    expect(shell).toContain('.settings-body :global(.card)');
    expect(shell).toContain('border-radius: var(--radius-md)');
  });
});

describe('SettingsMessengers channel tabs', () => {
  it('puts the channel picker in the right-side actions region', () => {
    expect(messengers).toContain('<div class="page-menu">');
    expect(messengers).toContain('label="Каналы мессенджеров"');
    expect(messengers).toContain('triggerLabel={activeTab.title}');
    expect(messengers).toContain('menuAlign="end"');
  });

  it('switches the channel by URL and keeps the menu in sync', () => {
    expect(messengers).toContain('router.navigate(`/settings/messengers/${item.code}`)');
    expect(messengers).toContain('radio: true');
    expect(messengers).toContain('checked: item.code === channelTab');
  });

  it('normalizes an unknown channel in the URL', () => {
    expect(messengers).toContain('router.navigate(`/settings/messengers/${DEFAULT_CHANNEL}`, true)');
  });

  it('shows one bot per tab', () => {
    expect(messengers).not.toContain('{#each channels as channel (channel.channel)}');
    expect(messengers).toContain('channels.find((item) => item.channel === channelTab)');
  });

  it('marks the active channel in the page badge id', () => {
    expect(messengers).toContain("settingsBadgeId('messengers', channelTab)");
  });

  it('collapses the picker label on narrow screens', () => {
    expect(messengers).toMatch(
      /@media \(max-width: 480px\)[\s\S]*?\.page-menu :global\(\.trigger-label\) \{\s*display: none;/
    );
  });
});

describe('SettingsUpdates feedback', () => {
  it('separates load errors from action errors', () => {
    expect(updates).toContain("let loadError = $state('');");
    expect(updates).toContain("let actionError = $state('');");
    expect(updates).toContain('role="alert"');
    expect(updates).toContain('role="status" aria-live="polite"');
  });

  it('treats an empty API payload as an error', () => {
    expect(updates).toContain('function requirePayload<T>');
    expect(updates).toContain('bad_response');
    expect(updates).toContain('Сервер вернул некорректный ответ при проверке обновлений');
  });

  it('confirms the update in a modal with the chain and warning', () => {
    expect(updates).toContain('<Modal');
    expect(updates).not.toContain('window.confirm');
    expect(updates).toContain('Обновить CRM7?');
    expect(updates).toContain('releaseChain.map((item) => item.version).join(\' → \')');
  });

  it('shows the release chain as a list of steps', () => {
    expect(updates).toContain('<ol>');
    expect(updates).toContain('{item.version}');
    expect(updates).toContain('formatDate(item.released_at)');
    expect(updates).toContain('item.commit');
  });

  it('distinguishes the installed environment from the interface build', () => {
    expect(updates).toContain('Версия окружения');
    expect(updates).toContain('CRM7_VERSION на сервере');
    expect(updates).toContain('Сборка интерфейса');
    expect(updates).toContain('APP_VERSION');
  });

  it('never reloads the page silently after success', () => {
    expect(updates).not.toContain('setTimeout(() => window.location.reload()');
    expect(updates).toContain('Перезагрузить страницу');
  });

  it('adapts long logs and facts to narrow screens', () => {
    expect(updates).toContain('@media (max-width: 720px)');
    expect(updates).toContain('overflow-wrap: anywhere');
    expect(updates).toContain('.dialog-actions :global(button)');
  });
});

describe('SettingsDatabase visual feedback', () => {
  it('keeps load and action errors separate from the form', () => {
    expect(database).toContain("let loadError = $state('');");
    expect(database).toContain("let actionError = $state('');");
    expect(database).toContain('role="alert"');
    expect(database).toContain('role="status" aria-live="polite"');
  });

  it('edits a draft instead of mutating loaded settings', () => {
    expect(database).toContain('let draft = $state<DatabaseDraft>');
    expect(database).toContain('function fillDraft(');
    expect(database).not.toContain('bind:value={db.host}');
    expect(database).not.toContain('bind:value={db.database}');
  });

  it('marks unsaved changes and disables save when there is nothing to save', () => {
    expect(database).toContain('const isDirty = $derived.by(');
    expect(database).toContain('Несохранённые изменения');
    expect(database).toContain('disabled={busyAction !== \'\' || !isDirty}');
  });

  it('groups connection fields and shows configuration facts', () => {
    expect(database).toContain('<h3>Адрес сервера</h3>');
    expect(database).toContain('<h3>Учётные данные</h3>');
    expect(database).toContain('<dl class="facts">');
    expect(database).toContain('Источник настроек');
    expect(database).toContain('Файл конфигурации');
  });

  it('shows a separate result card after a successful connection test', () => {
    expect(database).toContain('let checkResult = $state<');
    expect(database).toContain('Подключение установлено');
    expect(database).toContain('Проверка подключения');
    expect(database).toContain('checkResult.server');
  });

  it('places the connection check beside the status inside the card', () => {
    expect(database).toContain('class="card-actions"');
    expect(database).not.toContain('{#snippet actions()}');
    expect(database).toContain('title="Проверить текущие параметры подключения"');
    expect(database).toContain('size="sm"');
  });

  it('stacks facts and field groups on narrow screens', () => {
    expect(database).toContain('@media (max-width: 720px)');
    expect(database).toContain('.grid.two');
    expect(database).toContain('grid-template-columns: 1fr');
  });
});

describe('SettingsDocs document picker', () => {
  it('places the document picker in the header actions region', () => {
    expect(docsPage).toContain('{#snippet actions()}');
    expect(docsPage).not.toContain('{#snippet leading()}');
    expect(docsPage).toContain('<div class="page-menu">');
    expect(docsPage).toContain('triggerLabel={selectedDoc?.title ?? \'Документы\'}');
    expect(docsPage).toContain('menuAlign="end"');
  });

  it('keeps the header free of document hints', () => {
    expect(docsPage).not.toContain('{#snippet meta()}');
    expect(docsPage).not.toContain('код ${selectedDoc.code}');
    expect(docsPage).not.toContain('Документ {docs.indexOf(selectedDoc) + 1} из');
    expect(docsPage).not.toContain('{description}');
  });

  it('reflects the selected document in the URL and page badge', () => {
    expect(docsPage).toContain('router.navigate(`/settings/docs/${encodeURIComponent(document.code)}`)');
    expect(docsPage).toContain("settingsBadgeId('docs', selectedDoc?.code ?? routeSub)");
    expect(docsPage).toContain('parts[2] ? decodeURIComponent(parts[2]) : \'\'');
  });

  it('hands document state to the editor instead of duplicating the form', () => {
    expect(docsPage).toContain(
      '<LegalDocumentsEditor items={docs} value={selectedDoc} onSaved={handleSaved} />'
    );
    expect(editor).toContain('const external = $derived(items !== undefined);');
    expect(editor).toContain('{#if !external}');
    expect(editor).not.toContain('onMountCallback');
  });

  it('shows unsaved changes and unresolved placeholders in the form', () => {
    expect(editor).toContain('const isDirty = $derived(');
    expect(editor).toContain('Несохранённые изменения');
    expect(editor).toContain('Есть реквизиты');
    expect(editor).toContain('disabled={!isDirty}');
    expect(editor).toContain('role="status" aria-live="polite"');
  });

  it('collapses the header picker label on narrow screens', () => {
    expect(docsPage).toMatch(
      /@media \(max-width: 480px\)[\s\S]*?\.page-menu :global\(\.trigger-label\) \{\s*display: none;/
    );
  });
});
