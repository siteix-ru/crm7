// @ts-ignore — test-only Node API, not part of the browser bundle
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const moduleSettings = readFileSync(
  new URL('./ModuleSettings.svelte', import.meta.url),
  'utf8'
);
const admin = readFileSync(new URL('../../../views/Admin.svelte', import.meta.url), 'utf8');
const settings = readFileSync(new URL('../../../views/settings/SettingsModules.svelte', import.meta.url), 'utf8');
const shell = readFileSync(new URL('./SettingsShell.svelte', import.meta.url), 'utf8');

describe('ModuleSettings', () => {
  it('renders a single module as parameter and access cards', () => {
    expect(moduleSettings).toContain('<div class="module-settings-root">');
    expect(moduleSettings).toContain('>Параметры<');
    expect(moduleSettings).toContain('>Доступ по ролям<');
    expect(moduleSettings).not.toContain('<MultiSelect');
  });

  it('uses role chips instead of dropdowns', () => {
    expect(moduleSettings).toContain('class="chip"');
    expect(moduleSettings).toContain('class="chip on"');
    expect(moduleSettings).toContain('<button');
    expect(moduleSettings).toContain('toggleRole(');
    expect(moduleSettings).not.toContain('<MultiSelect');
    expect(moduleSettings).not.toContain('moduleRoleOptions');
  });

  it('tracks draft-baseline dirty state per card', () => {
    expect(moduleSettings).toContain('const dirty = $derived(keyOf(draft) !== source)');
    expect(moduleSettings).toContain('async function save()');
    expect(moduleSettings).toContain('function reset()');
  });

  it('sends the complete module list with the edited draft merged in', () => {
    expect(moduleSettings).toContain('modules: ModuleItem[];');
    expect(moduleSettings).toContain(
      'modules.map((item) => (item.code === draft.code ? draft : item))'
    );
    expect(moduleSettings).toContain('await saveModules(payload)');
    expect(moduleSettings).not.toContain('await saveModules([draft])');
  });

  it('keeps disabled module fields locked', () => {
    expect(moduleSettings).toContain('fieldsLocked = $derived(locked || !draft.enabled)');
    expect(moduleSettings).toContain('Модуль отключён');
  });

  it('does not expose inline module toggle (moved to Settings header)', () => {
    expect(moduleSettings).not.toContain('onenabledchange');
  });

  it('is used by Admin.svelte for the modules tab', () => {
    expect(admin).toContain("import ModuleSettings from '../lib/components/settings/ModuleSettings.svelte'");
    expect(admin).toContain('<ModuleSettings');
    expect(admin).toContain('modules={modules}');
    expect(admin).toContain('onsaved={(next) => onModuleSaved(next)}');
  });

  it('keeps the old inline module markup removed from Admin.svelte', () => {
    expect(admin).not.toContain('.module-card');
    expect(admin).not.toContain('.module-head');
    expect(admin).not.toContain('.module-settings-grid');
    expect(admin).not.toContain('MultiSelect');
    expect(admin).not.toContain('setModuleSetting(');
    expect(admin).not.toContain('setModuleLevels(');
  });
});

describe('Settings page header', () => {
  it('uses PageToolbar via SettingsShell for the settings/modules header', () => {
    expect(shell).toContain('<PageToolbar');
    expect(settings).toContain('import SettingsShell from');
    expect(settings).toContain('import ToolbarMenu from');
    expect(settings).toContain('<SettingsShell');
    expect(settings).toContain('<ToolbarMenu');
    expect(settings).toContain('label="Выбор модуля"');
  });

  it('shows module enabled state and toggle in toolbar meta', () => {
    expect(settings).toContain('.module-meta');
    expect(settings).toContain('module-meta-state');
    expect(settings).toContain('Модуль включён');
    expect(settings).toContain('Модуль отключён');
    expect(settings).toContain('toggleModule(activeModule.code)');
  });

  it('flattens the settings sidebar without expandable submenus', () => {
    expect(settings).not.toContain('modulesExpanded');
    expect(settings).not.toContain('mailExpanded');
    expect(settings).not.toContain('settings-nav-children');
    expect(settings).not.toContain('aria-expanded');
    expect(settings).toContain('router.navigate(`/settings/modules/');
  });
});
