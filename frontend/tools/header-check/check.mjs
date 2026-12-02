#!/usr/bin/env node
/**
 * Проверка шапок на PageToolbar + ToolbarMenu для переделанных страниц.
 *
 * Требуется запущенный фронтенд (npm run dev) и API.
 *
 * Переменные окружения:
 *   CRM_PASSWORD        — пароль админа
 *   CRM_BASE_URL        — фронтенд (по умолчанию http://localhost:5173)
 *   CRM_API_URL         — API v2 (по умолчанию прокси фронта: <BASE>/api/v2)
 *   CRM_ROUTES          — список маршрутов через запятую (по умолчанию из ROUTES)
 *   CRM_SHOTS_DIR       — каталог скриншотов (по умолчанию artifacts/header-check)
 *   CRM_BROWSER_CHANNEL — канал браузера (по умолчанию chrome)
 */
import { chromium } from 'playwright-core';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';

const BASE = (process.env.CRM_BASE_URL ?? 'http://localhost:5173').replace(/\/$/, '');
// По умолчанию API берём через прокси фронта — локальный API может слушать
// только внутренний порт, недоступный снаружи.
const API = (process.env.CRM_API_URL ?? `${BASE}/api/v2`).replace(/\/$/, '');
const CHANNEL = process.env.CRM_BROWSER_CHANNEL ?? 'chrome';
const OUT = path.resolve(process.env.CRM_SHOTS_DIR ?? 'artifacts/header-check');
const PASSWORD = process.env.CRM_PASSWORD ?? 'Secret123';

const ROUTES = [
  { name: 'cli-new', path: '/clients/new' },
  { name: 'staff-new', path: '/staff/new' },
  { name: 'subst-new', path: '/staff/substitutions/new' },
  { name: 'req-new', path: '/requests/new' },
  { name: 'price-type-new', path: '/stocks/price-types/new' },
  { name: 'price-type-edit', path: '/stocks/price-types/1' },
  { name: 'stock-group-new', path: '/stocks/groups/new' },
  { name: 'stock-group-edit', path: '/stocks/groups/1' },
  { name: 'subst-edit', path: '/staff/substitutions/25' },
  { name: 'wh-view', path: '/stocks/warehouses/1' },
  { name: 'profile', path: '/profile' },
  { name: 'manager-profile', path: '/users/18' },
  { name: 'about', path: '/about' }
];

const routes = (process.env.CRM_ROUTES
  ? process.env.CRM_ROUTES.split(',').map((item) => item.trim()).filter(Boolean)
  : ROUTES.map((item) => item.path)
).map((item) => {
  const found = ROUTES.find((route) => route.path === item);
  return found ?? { name: item.replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, ''), path: item };
});

const viewports = [
  { name: 'desktop', width: 1440, height: 900 },
  { name: 'mobile', width: 390, height: 844 }
];

function log(message) {
  process.stdout.write(`${message}\n`);
}

async function apiLogin(login, password) {
  const response = await fetch(`${API}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ login, password })
  });

  if (!response.ok) {
    throw new Error(`вход ${login}: HTTP ${response.status}`);
  }

  const payload = await response.json();
  return payload.data;
}

async function main() {
  const session = await apiLogin('admin', PASSWORD);

  await mkdir(OUT, { recursive: true });

  const browser = await chromium.launch({ channel: CHANNEL, headless: true });
  let failures = 0;

  try {
    for (const viewport of viewports) {
      const context = await browser.newContext({
        viewport: { width: viewport.width, height: viewport.height },
        locale: 'ru-RU',
        timezoneId: 'Europe/Moscow'
      });

      await context.addInitScript(
        ([token, user]) => {
          localStorage.setItem('crm_token', token);
          localStorage.setItem('crm_user', user);
        },
        [session.token, JSON.stringify(session.user)]
      );

      const page = await context.newPage();

      for (const route of routes) {
        await page.goto(`${BASE}/#${route.path}`, { waitUntil: 'domcontentloaded', timeout: 30000 });
        await page.waitForTimeout(1400);

        const report = await page.evaluate(() => {
          const toolbar = document.querySelector('.page-toolbar');
          const h1 = toolbar?.querySelector('h1');
          const trigger = toolbar?.querySelector('button[aria-haspopup="menu"]');
          const label = trigger?.querySelector('.trigger-label');
          const legacy = document.querySelector('.page-hero, .page-head');
          return {
            hasToolbar: Boolean(toolbar),
            h1Text: h1?.textContent?.trim() ?? null,
            h1Count: document.querySelectorAll('.page-toolbar h1').length,
            hasTrigger: Boolean(trigger),
            triggerLabel: label?.textContent?.trim() ?? null,
            triggerLabelVisible: label ? getComputedStyle(label).display !== 'none' : null,
            hasLegacy: Boolean(legacy),
            overflow:
              document.documentElement.scrollWidth - document.documentElement.clientWidth
          };
        });

  const problems = [];
  if (!report.hasToolbar) problems.push('нет .page-toolbar');
  if (report.h1Count !== 1) problems.push(`h1 в шапке: ${report.h1Count}`);
  const needsTrigger = route.name !== 'about';
  if (needsTrigger && !report.hasTrigger) problems.push('нет триггера меню');
  if (report.hasLegacy) problems.push('осталась legacy-шапка');
        if (report.overflow > 0) problems.push(`горизонтальное переполнение: ${report.overflow}px`);
        if (viewport.name === 'mobile' && report.triggerLabelVisible) {
          problems.push('подпись триггера не скрыта на мобильном');
        }

        await page.screenshot({
          path: path.join(OUT, `${route.name}-${viewport.name}.png`),
          fullPage: false
        });

        // Открываем меню и проверяем Escape + возврат фокуса.
        let menuReport = null;

        if (report.hasTrigger) {
          await page.click('button[aria-haspopup="menu"]');
          await page.waitForTimeout(400);

          menuReport = await page.evaluate(() => {
            const menu = document.querySelector('.page-toolbar [role="menu"]');
            return {
              open: Boolean(menu),
              items: menu
                ? Array.from(menu.querySelectorAll('[role="menuitem"],[role="menuitemradio"]')).map(
                    (item) => item.textContent?.trim() ?? ''
                  )
                : []
            };
          });

          await page.screenshot({
            path: path.join(OUT, `${route.name}-${viewport.name}-menu.png`),
            fullPage: false
          });

          await page.keyboard.press('Escape');
          await page.waitForTimeout(300);

          const closed = await page.evaluate(
            () => !document.querySelector('.page-toolbar [role="menu"]')
          );
          const focusBack = await page.evaluate(
            () => document.activeElement?.getAttribute('aria-haspopup') === 'menu'
          );

          if (!closed) problems.push('Escape не закрыл меню');
          if (!focusBack) problems.push('фокус не вернулся на триггер');
        }

        const status = problems.length === 0 ? 'OK' : `ПРОБЛЕМЫ: ${problems.join('; ')}`;
        if (problems.length > 0) failures++;

        log(
          `[${viewport.name}] ${route.path} — ${status}; h1="${report.h1Text}"; ` +
            `меню: ${menuReport ? JSON.stringify(menuReport.items) : '—'}`
        );
      }

      await context.close();
    }
  } finally {
    await browser.close();
  }

  log(failures === 0 ? 'Все проверки пройдены' : `Провалено проверок: ${failures}`);
  process.exitCode = failures === 0 ? 0 : 1;
}

main().catch((cause) => {
  process.stderr.write(`${cause.stack ?? cause}\n`);
  process.exitCode = 1;
});
