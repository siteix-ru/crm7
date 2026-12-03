// @ts-ignore — test-only Node API, not part of the browser bundle
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const mail = readFileSync(new URL('./SettingsMail.svelte', import.meta.url), 'utf8');
const modules = readFileSync(new URL('./SettingsModules.svelte', import.meta.url), 'utf8');
const messengers = readFileSync(new URL('./SettingsMessengers.svelte', import.meta.url), 'utf8');
const editor = readFileSync(
  new URL('../../lib/components/settings/LegalDocumentsEditor.svelte', import.meta.url),
  'utf8'
);
const audit = readFileSync(new URL('../AdminAudit.svelte', import.meta.url), 'utf8');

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
    expect(mail).toContain('triggerLabel="Разделы"');
    expect(mail).toContain('menuAlign="end"');
  });

  it('collapses the mail picker label on narrow screens', () => {
    expect(mail).toMatch(
      /@media \(max-width: 480px\)[\s\S]*?\.page-menu :global\(\.trigger-label\) \{\s*display: none;/
    );
  });

  it('places the messenger refresh button in the right-side actions region', () => {
    expect(messengers).toContain('{#snippet actions()}');
    expect(messengers).not.toContain('{#snippet leading()}');
    expect(messengers).toContain('onclick={refreshMessengers}');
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
