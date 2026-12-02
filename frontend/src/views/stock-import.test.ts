// @ts-ignore — тестовый Node API, не часть browser bundle
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

function source(path: string): string {
  return readFileSync(new URL(path, import.meta.url), 'utf8');
}

const app = source('../App.svelte');
const loaders = source('../lib/views-loaders.ts');
const stocks = source('./Stocks.svelte');
const page = source('./StockImport.svelte');

describe('отдельная страница импорта остатков', () => {
  it('имеет собственный маршрут и ленивый загрузчик', () => {
    expect(app).toContain("route === '/stocks/import'");
    expect(app).toContain('views.stockImport');
    expect(loaders).toContain("stockImport: () => import('../views/StockImport.svelte')");
  });

  it('не оставляет модалку и иконку импорта в STK-LIST', () => {
    expect(stocks).not.toContain('openImport');
    expect(stocks).not.toContain('importOpen');
    expect(stocks).not.toContain('Импорт остатков из 1С');
    expect(stocks).not.toContain('Импорт из 1С');
  });

  it('разделяет форму и историю пунктами меню с URL-состоянием', () => {
    expect(page).toContain('<PageToolbar');
    expect(page).toContain('<ToolbarMenu');
    expect(page).toContain('items={itemMenuItems}');
    expect(page).toContain('triggerLabel={currentTabLabel}');
    expect(page).toContain('radio: true');
    expect(page).toContain('router.navigate(`/stocks/import?tab=${next}`, true)');
    expect(page).toContain("tabFromUrl === 'history'");
    expect(page).toContain('id="import-panel-upload"');
    expect(page).toContain('id="import-panel-history"');
    expect(page).toContain('{#snippet actions()}');
    expect(page).toContain('void focusMenu()');
    expect(page).not.toContain('role="tablist"');
    expect(page).not.toContain('role="tabpanel"');
  });

  it('keeps the import result and confirmation consistent', () => {
    expect(page).toContain("selectTab('history', true)");
    expect(page).toContain('{@render confirmBlock()}');
    expect(page).toContain('pendingMapping');
    expect(page).toContain('runImport(pendingMapping ?? undefined)');
    expect(page).not.toContain('Проверить и загрузить');
  });

  it('переиспользует существующие API и показывает историю', () => {
    expect(page).toContain('importLevels(');
    expect(page).toContain('importHistory(');
    expect(page).toContain('needs_mapping');
    expect(page).toContain('jobs.length');
    expect(page).toContain('updates.length');
  });

  it('использует современную form-разметку с доступными полями', () => {
    expect(page).toContain('<label for="import-file">');
    expect(page).toContain('<label for="import-date">');
    expect(page).toContain('role="alert"');
    expect(page).toContain('role="status"');
    expect(page).toContain('import-layout');
  });

  it('проверяет права на маршруте', () => {
    expect(app).toContain("!auth.can('stocks.import')");
    expect(app).toContain('!appSettings.stockEditEnabled');
  });
});
