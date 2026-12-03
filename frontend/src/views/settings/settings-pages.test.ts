// @ts-ignore — test-only Node API, not part of the browser bundle
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const mail = readFileSync(new URL('./SettingsMail.svelte', import.meta.url), 'utf8');
const modules = readFileSync(new URL('./SettingsModules.svelte', import.meta.url), 'utf8');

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
