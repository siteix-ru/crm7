/**
 * Лёгкие e2e-проверки критичных сценариев CRM7 через playwright-core и системный Edge.
 *
 * Запуск:
 *   CRM_PASSWORD_FILE=%TEMP%\opencode\seed_passwords.json npm run e2e
 *
 * Переменные окружения:
 *   CRM_BASE_URL         фронтенд (по умолчанию http://localhost:5174)
 *   CRM_API_URL          API v2 (по умолчанию http://127.0.0.1:8080/api/v2)
 *   CRM_PASSWORD_FILE    JSON {"login": "password"}
 *   CRM_PASSWORD         общий пароль
 *   CRM_BROWSER_CHANNEL  канал Playwright (по умолчанию msedge; «bundled» — встроенный chromium)
 *   CRM_HEADED=1         показать окно браузера
 *   CRM_E2E_MOBILE=1     только мобильные сценарии (viewport 390×844, touch, без msedge)
 *   CRM_E2E_ONLY         список сценариев через запятую (фильтр по подстроке имени)
 *   CRM_E2E_SMOKE=1      только сценарии с флагом smoke (для CI)
 */

import { chromium } from 'playwright-core';
import { mkdir, readFile, stat } from 'node:fs/promises';
import path from 'node:path';

const BASE = (process.env.CRM_BASE_URL ?? 'http://localhost:5174').replace(/\/$/, '');
const API = (process.env.CRM_API_URL ?? 'http://127.0.0.1:8080/api/v2').replace(/\/$/, '');
const CHANNEL = process.env.CRM_BROWSER_CHANNEL ?? 'msedge';
const HEADED = process.env.CRM_HEADED === '1';
const MOBILE = process.env.CRM_E2E_MOBILE === '1';
const SMOKE = process.env.CRM_E2E_SMOKE === '1';
// Сценарии, создающие записи без штатного API удаления, по умолчанию не запускаются.
const PERSISTENT = process.env.CRM_E2E_PERSISTENT === '1';
const launchOptions = {
  ...(CHANNEL && CHANNEL !== 'bundled' ? { channel: CHANNEL } : {}),
  headless: !HEADED,
  args: ['--no-proxy-server', '--proxy-bypass-list=*']
};
const ONLY = (process.env.CRM_E2E_ONLY ?? '')
  .split(',')
  .map((item) => item.trim())
  .filter(Boolean);
const OUT = path.resolve('artifacts/e2e');

const log = (message) => process.stdout.write(`${message}\n`);

async function loadPasswords() {
  if (!process.env.CRM_PASSWORD_FILE) {
    return {};
  }

  const raw = await readFile(process.env.CRM_PASSWORD_FILE, 'utf8');

  return JSON.parse(raw.replace(/^\uFEFF/, ''));
}

function passwordFor(login, passwords) {
  return passwords[login] ?? process.env.CRM_PASSWORD ?? '';
}

async function apiLogin(login, password) {
  const response = await fetch(`${API}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ login, password })
  });

  if (!response.ok) {
    throw new Error(`не удалось войти как ${login}: HTTP ${response.status}`);
  }

  return (await response.json()).data;
}

async function apiGetStatus(path, token) {
  const response = await fetch(`${API}${path}`, {
    headers: { Authorization: `Bearer ${token}` }
  });

  return response.status;
}

function assert(condition, message) {
  if (!condition) {
    throw new Error(message);
  }
}

async function expectVisible(locator, message, timeout = 15000) {
  try {
    await locator.first().waitFor({ state: 'visible', timeout });
  } catch {
    throw new Error(message);
  }
}

async function openReqTab(page, name) {
  const trigger = page.locator('.toolbar-actions [aria-haspopup="menu"]');

  await expectVisible(trigger, 'нет меню разделов заявки');
  await trigger.click();
  await page
    .getByRole('menu', { name: 'Разделы и действия заявки' })
    .getByRole('menuitemradio', { name })
    .click();
}

function slug(name) {
  return name
    .toLowerCase()
    .replace(/[^a-zа-я0-9]+/gi, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 60);
}

const scenarios = [
  {
    name: 'вход через форму и выход',
    role: 'manager',
    bare: true,
    async run(page, ctx) {
      await page.goto(`${BASE}/#/login`, { waitUntil: 'domcontentloaded' });
      await page.locator('input[name="login"]').fill(ctx.login);
      await page.locator('input[name="password"]').fill(ctx.password);
      await page.getByRole('button', { name: 'Войти' }).click();

      await expectVisible(page.locator('nav.rail-nav'), 'после входа не появилась навигация');

      await page.goto(`${BASE}/#/profile`, { waitUntil: 'domcontentloaded' });
      await page.getByRole('tab', { name: 'Сессии' }).click();
      await page.getByRole('button', { name: 'Выйти из текущей сессии' }).click();

      await expectVisible(
        page.locator('input[name="login"]'),
        'после выхода не вернулись на экран входа'
      );
    }
  },
  {
    name: 'профиль: поля сотрудника и компактная смена пароля',
    role: 'admin',
    async run(page) {
      await page.goto(`${BASE}/#/profile`, { waitUntil: 'domcontentloaded' });

      for (const label of ['Отдел', 'Город', 'Офис']) {
        await expectVisible(page.getByLabel(label), `в профиле сотрудника нет поля «${label}»`);
      }

      await page.getByRole('tab', { name: 'Безопасность' }).click();
      const currentPassword = page.getByLabel('Текущий пароль');
      await expectVisible(currentPassword, 'не открылась форма смены пароля');

      const box = await currentPassword.boundingBox();
      assert(box !== null && box.width <= 680, 'поля смены пароля растянуты слишком широко');
    }
  },
  {
    name: 'профиль: поля клиента',
    role: 'client',
    async run(page) {
      await page.goto(`${BASE}/#/profile`, { waitUntil: 'domcontentloaded' });

      for (const label of ['Компания', 'ИНН', 'Город', 'Адрес']) {
        await expectVisible(page.getByLabel(label), `в профиле клиента нет поля «${label}»`);
      }
    }
  },
  {
    name: 'новая заявка: выбор клиента из поиска',
    role: 'manager',
    async run(page) {
      await page.goto(`${BASE}/#/requests/new`, { waitUntil: 'domcontentloaded' });

      const input = page.locator('.client-search input');
      await expectVisible(input, 'нет поля поиска клиента');
      await input.click();

      const items = page.locator('.cl-item');
      await expectVisible(items.first(), 'не появился список клиентов');
      const count = await items.count();
      assert(count > 0 && count <= 15, `в списке должно быть 10-15 клиентов, а не ${count}`);

      const submit = page.getByRole('button', { name: 'Создать заявку' });
      assert(await submit.isDisabled(), 'без выбранного клиента создание заявки должно быть заблокировано');

      await input.fill('7700000003');
      const innItem = page.locator('.cl-item', { hasText: '7700000003' });
      await expectVisible(innItem.first(), 'поиск по ИНН не вернул клиента');
      await innItem.first().click();

      await expectVisible(page.locator('.client-selected'), 'после выбора нет подтверждения клиента');
      await expectVisible(page.getByText(/ИНН 7700000003/), 'в выбранном клиенте нет ИНН');

      const priceType = page.getByLabel('Тип цены');

      if ((await priceType.count()) > 0) {
        const current = await priceType.inputValue();

        if (!current || current === '0') {
          await priceType.selectOption({ index: 1 });
        }
      }

      assert(!(await submit.isDisabled()), 'после выбора клиента создание заявки должно быть доступно');

      await page.locator('.cs-clear').click();
      await expectVisible(input, 'после сброса не вернулось поле поиска');
      await input.fill('Иванов');
      assert(await submit.isDisabled(), 'введённый вручную текст без выбора не должен проходить проверку');
    }
  },
  {
    name: 'новая заявка: черновик сохраняется и переживает перезагрузку',
    role: 'manager',
    async run(page, { session }) {
      await page.goto(`${BASE}/#/requests/new`, { waitUntil: 'domcontentloaded' });

      const subject = page.getByLabel('Тема заявки');
      const value = `Черновик e2e ${Date.now()}`;

      await expectVisible(subject, 'нет поля «Тема заявки»');
      await subject.fill(value);
      await expectVisible(page.getByText(/Черновик сохранён/), 'черновик не сохранился автоматически');

      const match = page.url().match(/draft=(\d+)/);

      assert(match, 'после сохранения черновика в адресе нет draft=');

      const draftId = Number(match[1]);
      const updated = `${value} — дополнено`;
      const headers = { Authorization: `Bearer ${session.token}` };

      try {
        await subject.fill(updated);
        await page.waitForTimeout(2500);

        const afterUpdate = page.url().match(/draft=(\d+)/);

        assert(
          afterUpdate !== null && Number(afterUpdate[1]) === draftId,
          'при изменении черновика создаётся новый вместо обновления текущего'
        );

        await page.reload({ waitUntil: 'domcontentloaded' });
        await expectVisible(subject, 'после перезагрузки нет поля «Тема заявки»');
        await page.waitForTimeout(1000);
        assert((await subject.inputValue()) === updated, 'после перезагрузки тема черновика не восстановилась');
      } finally {
        const removed = await fetch(`${API}/request-drafts/${draftId}`, {
          method: 'DELETE',
          headers
        });

        assert(removed.status === 200, `удаление черновика: HTTP ${removed.status}`);
        const missing = await fetch(`${API}/request-drafts/${draftId}`, { headers });

        assert(missing.status === 404, `черновик не удалён: HTTP ${missing.status}`);
      }
    }
  },
  {
    name: 'заявки: карточка и вкладки',
    role: 'manager',    async run(page) {
      await page.goto(`${BASE}/#/requests`, { waitUntil: 'domcontentloaded' });
      const card = page
        .locator('[role="row"]')
        .filter({ has: page.locator('.col-count', { hasText: /[1-9]/ }) })
        .first()
        .locator('.row-link');
      await expectVisible(card, 'нет заявки с позициями в списке');
      await card.click();

      const reqMenu = page.locator('.toolbar-actions [aria-haspopup="menu"]');
      await expectVisible(reqMenu, 'нет меню разделов заявки');
      await reqMenu.click();
      await expectVisible(
        page.getByRole('menuitemradio', { name: /^Заявка/ }),
        'нет раздела «Заявка» в меню'
      );
      await expectVisible(
        page.getByRole('menuitemradio', { name: /^История/ }),
        'нет раздела «Активность» в меню'
      );
      await page.keyboard.press('Escape');
      await expectVisible(page.locator('.main .items-card'), 'состав заявки не в основной колонке');
      await expectVisible(
        page.locator('.side .side-description-card'),
        'описание не в правой колонке'
      );
      assert(
        (await page.getByRole('heading', { name: 'Итого' }).count()) === 0,
        'блок «Итого» не удалён'
      );

      await openReqTab(page, /^История/);
      await expectVisible(
        page.getByRole('heading', { name: 'Новое событие' }),
        'нет формы добавления события'
      );

      const subject = page.getByRole('combobox', { name: 'Тема' });
      await expectVisible(subject, 'нет поля темы');
      const saveEvent = page.getByRole('button', { name: 'Сохранить' });
      assert(await saveEvent.isDisabled(), 'кнопка «Сохранить» активна без темы');
      await subject.fill('E2E событие');
      assert(!(await saveEvent.isDisabled()), 'кнопка «Сохранить» не активировалась после темы');

      const hiddenFromClient = page.getByRole('checkbox', { name: 'Не доступно клиенту' });

      if ((await hiddenFromClient.count()) > 0) {
        assert(
          await hiddenFromClient.isChecked(),
          'чекбокс «Не доступно клиенту» не включён по умолчанию'
        );
      }
      await expectVisible(
        page.getByPlaceholder('Описание события (необязательно)'),
        'поле описания не показано сразу'
      );
      assert(
        (await page.getByRole('button', { name: 'Добавить описание' }).count()) === 0,
        'кнопка «Добавить описание» осталась'
      );
      assert(
        (await page.getByText('Выбрать файл (до 10 МБ)').count()) === 0,
        'в композере событий осталось поле файла'
      );
      const helperToggle = page.getByRole('button', { name: 'Подсказка по событиям' });
      await expectVisible(helperToggle, 'нет иконки подсказки');
      assert(
        (await page.getByText('Как добавить событие').count()) === 0,
        'текст подсказки виден без клика'
      );
      await helperToggle.click();
      await expectVisible(page.getByText('Как добавить событие'), 'подсказка не раскрылась');
      await page.getByRole('heading', { name: 'Новое событие' }).click();
      await page.waitForTimeout(150);
      assert(
        (await page.getByText('Как добавить событие').count()) === 0,
        'подсказка не закрылась по клику вне'
      );

      await expectVisible(page.locator('.event-list-card h2'), 'нет блока «История»');
      assert(
        (await page.locator('.events-head-actions').count()) === 0,
        'осталась ссылка на модалку истории'
      );
      const discussion = page.locator('.event-list-card .discussion');

      if ((await discussion.count()) > 0) {
        assert(
          (await discussion.evaluate((el) => getComputedStyle(el).overflowY)) === 'visible',
          'в истории есть внутренний скролл'
        );
      }

      await openReqTab(page, /^Файлы/);
      await expectVisible(
        page.getByRole('heading', { name: 'Файлы заявки' }),
        'нет вкладки «Файлы заявки»'
      );
      await expectVisible(
        page.getByRole('heading', { name: 'Добавить файл' }),
        'нет блока добавления файла'
      );
      const fileHidden = page.getByRole('checkbox', { name: 'Не доступно клиенту' });

      if ((await fileHidden.count()) > 0) {
        assert(
          await fileHidden.isChecked(),
          'чекбокс «Не доступно клиенту» для файла не включён по умолчанию'
        );
      }
      assert(
        (await page.getByRole('heading', { name: 'Параметры' }).count()) === 0,
        'на вкладке файлов видны «Параметры»'
      );
      assert(
        (await page.getByRole('heading', { name: 'Итого' }).count()) === 0,
        'на вкладке файлов виден блок «Итого»'
      );
      await page.getByRole('button', { name: 'Добавить комментарий' }).click();
      await expectVisible(
        page.getByPlaceholder('Комментарий к файлу'),
        'комментарий к файлу не раскрылся'
      );

      await openReqTab(page, 'Чат');
      await expectVisible(
        page.getByRole('heading', { name: 'Чат по заявке' }),
        'нет вкладки «Чат по заявке»'
      );
      assert(
        (await page.getByRole('heading', { name: 'Параметры' }).count()) === 0,
        'на вкладке чата видны «Параметры»'
      );
      assert(
        (await page.getByRole('heading', { name: 'Итого' }).count()) === 0,
        'на вкладке чата виден блок «Итого»'
      );

      await openReqTab(page, 'Клиент');
      await expectVisible(page.locator('.client-tab'), 'нет вкладки «Клиент»');
      await expectVisible(page.locator('.client-tab .client-facts').first(), 'нет данных клиента');
      assert(
        (await page.locator('.client-tab .client-stat').count()) === 0,
        'на вкладке клиента осталась статистика заявок'
      );
      assert(
        (await page.locator('.side').count()) === 0,
        'на вкладке клиента осталась боковая колонка'
      );

      await openReqTab(page, /^Заявка/);
      await expectVisible(page.locator('.it-row:not(.it-head)').first(), 'в составе нет позиций');
      assert(
        (await page.locator('.side-client-card').count()) === 0,
        'в боковой колонке остался блок клиента'
      );
    }
  },
  {
    name: 'заявка: три модалки мета-полей и глубокая ссылка на чат',
    role: 'manager',
    async run(page) {
      await page.goto(`${BASE}/#/requests`, { waitUntil: 'domcontentloaded' });
      const card = page
        .locator('[role="row"]')
        .filter({ has: page.locator('.col-count', { hasText: /[1-9]/ }) })
        .first()
        .locator('.row-link');
      await expectVisible(card, 'нет заявки для проверки модалок');
      await card.click();

      const menu = page.locator('.toolbar-actions [aria-haspopup="menu"]');
      const dialogs = [
        ['Название и описание', 'Название и описание'],
        ['Приоритет', 'Приоритет заявки'],
        ['Срок', 'Срок заявки']
      ];

      for (const [item, title] of dialogs) {
        await menu.click();
        await page.getByRole('menuitem', { name: item, exact: true }).click();
        const dialog = page.getByRole('dialog', { name: title });
        await expectVisible(dialog, `не открылась модалка «${title}»`);
        await expectVisible(
          dialog.getByRole('textbox', { name: /Комментарий/ }),
          `в модалке «${title}» нет комментария для истории`
        );
        await page.keyboard.press('Escape');
      }

      const id = (page.url().split('/requests/')[1] ?? '').split('?')[0];
      assert(id !== '', 'не удалось получить ID заявки из URL');
      const chatRequest = page.waitForRequest(
        (request) => request.url().includes('/chat/threads/') && request.url().includes('/messages'),
        { timeout: 5000 }
      );
      await page.goto(`${BASE}/#/requests/${id}?tab=chat`, { waitUntil: 'domcontentloaded' });
      await expectVisible(page.locator('.chat-card'), 'глубокая ссылка на чат не открыла вкладку');
      await expectVisible(page.locator('.chat-body'), 'чат не загрузился по глубокой ссылке');
      try {
        await chatRequest;
      } catch {
        throw new Error('глубокая ссылка на чат не вызвала загрузку сообщений');
      }
      try {
        await page.locator('.chat-center').waitFor({ state: 'hidden', timeout: 5000 });
      } catch {
        throw new Error('чат по глубокой ссылке остался в состоянии загрузки');
      }
    }
  },
  {
    name: 'заявка: ARIA и клавиатурная навигация по вкладкам',
    role: 'manager',
    smoke: true,
    async run(page, ctx) {
      const response = await fetch(`${API}/requests?per_page=1`, {
        headers: { Authorization: `Bearer ${ctx.session.token}` }
      });

      assert(response.ok, `не удалось получить заявку: HTTP ${response.status}`);

      const requestId = (await response.json()).data.items[0]?.id;

      assert(requestId, 'нет заявки для проверки вкладок');
      await page.goto(`${BASE}/#/requests/${requestId}`, { waitUntil: 'domcontentloaded' });

      const trigger = page.locator('.toolbar-actions [aria-haspopup="menu"]');
      await expectVisible(trigger, 'нет меню разделов заявки');
      await expectVisible(page.locator('[role="region"][aria-label^="Заявка:"]'), 'нет панели раздела');
      await trigger.click();

      const menu = page.getByRole('menu', { name: 'Разделы и действия заявки' });
      await expectVisible(menu, 'меню разделов не открылось');
      await expectVisible(menu.getByRole('menuitem', { name: 'Назад к списку' }), 'в меню нет «Назад»');

      const tabs = menu.getByRole('menuitemradio');
      const count = await tabs.count();

      assert(count >= 4, `ожидалось не менее 4 разделов в меню, а не ${count}`);
      assert(
        (await menu.locator('[aria-checked="true"]').count()) === 1,
        'должен быть выбран ровно один раздел'
      );

      await tabs.first().focus();
      await page.keyboard.press('ArrowDown');
      assert(
        await tabs.nth(1).evaluate((el) => el === document.activeElement),
        'ArrowDown не перевёл фокус на следующий раздел'
      );

      const allItems = menu.locator(
        '[role="menuitem"]:not([disabled]), [role="menuitemradio"]:not([disabled]), [role="menuitemcheckbox"]:not([disabled])'
      );

      await page.keyboard.press('End');
      assert(
        await allItems.last().evaluate((el) => el === document.activeElement),
        'End не перевёл фокус на последний пункт меню'
      );

      await page.keyboard.press('Home');
      assert(
        await allItems.first().evaluate((el) => el === document.activeElement),
        'Home не перевёл фокус на первый пункт меню'
      );

      await tabs.first().focus();
      await page.keyboard.press('Enter');
      assert(
        (await page.locator('[role="region"][aria-label="Заявка: Заявка"]').count()) === 1,
        'Enter не выбрал первый раздел'
      );
    }
  },
  {
    name: 'клиенты: создание из списка',
    role: 'manager',
    // Безопасного DELETE /clients/{id} нет: только для изолированной тестовой БД.
    persistent: true,
    async run(page) {
      await page.goto(`${BASE}/#/clients`, { waitUntil: 'domcontentloaded' });
      const listMenu = page.locator('.toolbar-actions [aria-haspopup="menu"]');
      await expectVisible(listMenu, 'нет меню действий со списком клиентов');
      await listMenu.click();
      await expectVisible(page.getByRole('menuitem', { name: 'Новый клиент' }), 'нет пункта создания клиента');

      await page.getByRole('menuitem', { name: 'Новый клиент' }).click();
      await expectVisible(page.getByRole('heading', { name: 'Новый клиент' }), 'не открылась страница создания клиента');

      const stamp = Date.now();
      const name = `E2E Клиент ${stamp}`;
      await page.getByLabel('Тип клиента').selectOption('legal');
      await page.getByLabel(/ФИО|Имя клиента|Контактное лицо/).fill(name);
      await page.getByLabel('Должность').fill('Директор E2E');
      await page.getByLabel('Название организации').fill('E2E Test LLC');
      await page.getByLabel(/ИНН/).fill(String(stamp).slice(-10).padStart(10, '1'));
      await page.getByLabel('Город').fill('E2E Город');
      await page.getByLabel('Адрес').fill('E2E улица, 1');
      await page.getByLabel('Телефон').fill(`+7999${String(stamp).slice(-6)}`);
      await page.getByLabel('E-mail').fill(`e2e-client-${stamp}@example.test`);

      const priceCard = page.locator('section.card', { hasText: 'Доступные цены' });

      if ((await priceCard.count()) > 0) {
        const priceTrigger = priceCard.getByRole('button', { name: 'Типы цен' });

        if ((await priceTrigger.count()) > 0) {
          await priceTrigger.click();

          const firstOption = page
            .getByRole('listbox', { name: 'Типы цен' })
            .getByRole('checkbox')
            .first();

          if ((await firstOption.count()) > 0) {
            await firstOption.check();
          }
        }
      }

      await page.getByRole('button', { name: 'Создать клиента' }).last().click();
      await expectVisible(page.getByRole('heading', { name: 'Клиент создан' }), 'не появилось окно с учётными данными');

      const credentials = page.locator('.credential code');
      const login = (await credentials.nth(0).textContent()).trim();
      const password = (await credentials.nth(1).textContent()).trim();
      assert(login.length >= 3, `некорректный логин: ${login}`);
      assert(password.length >= 10, `некорректный пароль: ${password}`);

      await page.getByRole('button', { name: 'Открыть карточку' }).click();
      await expectVisible(page.locator('h1', { hasText: name }), 'не открылась карточка созданного клиента');
      assert(
        (await page.getByRole('button', { name: 'Передать клиента' }).count()) === 0,
        'в карточке клиента осталась передача клиента'
      );
      const cardMenu = page.locator('.toolbar-actions [aria-haspopup="menu"]');
      await cardMenu.click();
      await page.getByRole('menuitemradio', { name: 'Профиль' }).click();
      await expectVisible(
        page.getByRole('heading', { name: 'Личные данные' }),
        'в карточке клиента нет блока личных данных'
      );
      await expectVisible(page.getByText('E2E Город'), 'в карточке клиента нет города');
      await expectVisible(page.getByText('E2E улица, 1'), 'в карточке клиента нет адреса');

      await cardMenu.click();
      const sessionsItem = page.getByRole('menuitem', { name: 'Завершить все сессии' });

      if ((await sessionsItem.count()) > 0) {
        await sessionsItem.click();
        const sessionsDialog = page.getByRole('dialog');
        await expectVisible(sessionsDialog, 'не открылась модалка завершения сессий');
        await sessionsDialog.getByRole('button', { name: 'Завершить сессии' }).click();
        await expectVisible(page.getByText('Все сессии клиента завершены'), 'сессии клиента не завершены');
      } else {
        await page.keyboard.press('Escape');
      }
    }
  },
  {
    name: 'CLI-LIST: меню «Ещё» закрывается по клику вне',
    role: 'admin',
    smoke: true,
    async run(page) {
      await page.goto(`${BASE}/#/clients`, { waitUntil: 'domcontentloaded' });
      const trigger = page.locator('.toolbar-menu-root [aria-haspopup="menu"]');
      await trigger.click();
      assert((await trigger.getAttribute('aria-expanded')) === 'true', 'меню не открылось');
      await expectVisible(page.locator('.toolbar-menu-root [role="menu"]'), 'меню не отображается');

      await page.getByRole('heading', { name: 'Клиенты' }).click();
      assert(
        (await trigger.getAttribute('aria-expanded')) === 'false',
        'меню не закрылось по клику вне'
      );
      assert((await page.locator('.toolbar-menu-root [role="menu"]').count()) === 0, 'меню осталось в DOM');
    }
  },
  {
    name: 'клиенты: фильтры по статусу, менеджеру и городу',
    role: 'admin',
    async run(page, ctx) {
      const headers = { Authorization: `Bearer ${ctx.session.token}` };
      const [listResponse, managersResponse] = await Promise.all([
        fetch(`${API}/clients?per_page=100`, { headers }),
        fetch(`${API}/managers`, { headers })
      ]);
      assert(listResponse.ok, `не удалось загрузить клиентов: HTTP ${listResponse.status}`);
      assert(managersResponse.ok, `не удалось загрузить менеджеров: HTTP ${managersResponse.status}`);

      const managerIds = new Set(
        (await managersResponse.json()).data.items.map((manager) => manager.id)
      );
      let target = (await listResponse.json()).data.items.find(
        (client) =>
          client.manager !== null &&
          managerIds.has(client.manager.id) &&
          client.city !== '' &&
          client.reg_state === 'active' &&
          client.active
      );

      // Клиентов в этом сценарии не создаём: штатного DELETE /clients/{id} нет,
      // поэтому тестовые записи накапливались бы между прогонами.
      assert(target, 'нет активного клиента с менеджером и городом для проверки фильтров');

      await fetch(`${API}/preferences/filters/clients`, { method: 'DELETE', headers });
      await page.goto(`${BASE}/#/clients`, { waitUntil: 'domcontentloaded' });
      await page.locator('.toolbar-menu-root [aria-haspopup="menu"]').click();
      await page.getByRole('menuitem', { name: 'Фильтры' }).click();

      const dialog = page.getByRole('dialog');
      await dialog.getByRole('button', { name: 'Статусы' }).click();
      await dialog.getByRole('checkbox', { name: 'Активные', exact: true }).click();
      await dialog.getByRole('button', { name: 'Статусы' }).click();
      await dialog.getByRole('button', { name: 'Менеджеры' }).click();
      await dialog.getByRole('checkbox', { name: target.manager.name, exact: true }).first().click();
      await dialog.getByRole('button', { name: 'Менеджеры' }).click();
      await dialog.getByRole('button', { name: 'Города' }).click();
      const cityBox = dialog.getByRole('checkbox', { name: target.city, exact: true }).first();
      assert((await cityBox.count()) === 1, `город «${target.city}» не найден в списке`);
      await cityBox.click();
      assert(await cityBox.isChecked(), `город «${target.city}» не отметился`);
      await dialog.getByRole('button', { name: 'Города' }).click();

      const requestPromise = page.waitForRequest(
        (request) =>
          request.url().includes('/api/v2/clients?') && request.url().includes('managers=')
      );

      await dialog.getByRole('button', { name: 'Применить' }).click();
      const requestUrl = new URL((await requestPromise).url());

      assert(
        requestUrl.searchParams.get('state') === 'active',
        'в запрос не попал фильтр по статусу'
      );
      assert(
        requestUrl.searchParams.get('managers') === String(target.manager.id),
        'в запрос не попал фильтр по менеджеру'
      );
      assert(requestUrl.searchParams.get('cities') === target.city, 'в запрос не попал фильтр по городу');

      await expectVisible(
        page.locator('.client-table .ct-row:not(.ct-head), .tiles-grid .tile').first(),
        'после применения фильтров список клиентов пуст'
      );
    }
  },
  {
    name: 'сотрудники: создание и карточка',
    role: 'admin',
    // Создаёт пользователя и клиента, удаление штатным API отсутствует.
    persistent: true,
    async run(page, ctx) {
      await page.goto(`${BASE}/#/staff`, { waitUntil: 'domcontentloaded' });
      await expectVisible(page.getByRole('heading', { name: 'Сотрудники' }), 'не открылся список сотрудников');
      await expectVisible(page.getByRole('button', { name: 'Новый сотрудник' }), 'нет кнопки добавления сотрудника');

      await page.getByRole('button', { name: 'Новый сотрудник' }).click();
      await expectVisible(page.getByRole('heading', { name: 'Новый сотрудник' }), 'не открылась форма создания');

      const stamp = Date.now();
      const name = `E2E Сотрудник ${stamp}`;
      const email = `staff-${stamp}@example.test`;
      const city = `E2E город ${stamp}`;
      await page.getByLabel(/ФИО/).fill(name);
      await page.getByLabel('E-mail *').fill(email);
      await page.getByLabel('Телефон').fill(`+7993${String(stamp).slice(-6)}`);
      await page.getByLabel('Должность').fill('Менеджер E2E');
      await page.getByLabel('Отдел').fill('E2E отдел');
      await page.getByLabel('Город').fill(city);
      await page.getByLabel('Офис').fill('E2E офис');

      await page.getByRole('button', { name: 'Создать сотрудника' }).click();
      await expectVisible(page.getByRole('heading', { name: 'Сотрудник создан' }), 'не появились учётные данные');

      const credentials = page.locator('.credential code');
      const generatedLogin = (await credentials.nth(0).textContent()).trim();
      assert(generatedLogin.length >= 3, 'некорректный логин сотрудника');
      assert(generatedLogin !== email, 'логин должен быть отделён от e-mail');
      assert((await credentials.nth(1).textContent()).trim().length >= 10, 'некорректный пароль сотрудника');
      // Кнопка показывается только при настроенной почте и праве mail.recovery.
      if ((await page.getByRole('button', { name: 'Отправить на почту' }).count()) > 0) {
        await expectVisible(
          page.getByRole('button', { name: 'Отправить на почту' }),
          'нет кнопки отправки данных на почту'
        );
      }

      await page.getByRole('button', { name: 'Открыть карточку' }).click();
      await expectVisible(page.locator('h1', { hasText: name }), 'не открылась карточка сотрудника');
      const staffId = Number(page.url().split('/').pop());
      const clientsResponse = await fetch(`${API}/users/${staffId}/clients`, {
        headers: { Authorization: `Bearer ${ctx.session.token}` }
      });
      assert(
        clientsResponse.ok,
        `не удалось получить клиентов сотрудника: HTTP ${clientsResponse.status}`
      );
      assert(
        (await clientsResponse.json()).data.items.length === 0,
        'у нового сотрудника не должно быть клиентов'
      );
      await expectVisible(
        page.getByRole('heading', { name: 'Клиенты менеджера' }),
        'в карточке нет блока клиентов менеджера'
      );
      await expectVisible(
        page.getByText('Закреплённых клиентов нет'),
        'для нового сотрудника не показано пустое состояние клиентов'
      );
      await expectVisible(
        page.getByRole('heading', { name: 'История профиля' }),
        'в профиле сотрудника нет истории учётной записи'
      );
      await expectVisible(page.getByText('Сотрудник создан'), 'в истории нет события создания');
      await expectVisible(page.getByText('E2E отдел'), 'отдел не сохранился');
      await expectVisible(page.getByText(city), 'город не сохранился');
      await expectVisible(page.getByText('E2E офис'), 'офис не сохранился');
      assert((await page.getByText('Типы цен').count()) === 0, 'у сотрудника не должно быть типов цен');
      assert((await page.getByRole('button', { name: 'Редактировать' }).count()) === 0, 'в шапке не должно быть кнопки редактирования');

      await page.getByRole('button', { name: 'Изменить Должность' }).click();
      const positionDialog = page.getByRole('dialog');
      await expectVisible(positionDialog.getByLabel('Должность'), 'не открылась модалка должности');
      await positionDialog.getByLabel('Должность').fill('Старший менеджер E2E');
      await positionDialog.getByRole('button', { name: 'Сохранить' }).click();
      await expectVisible(page.getByText('Данные сохранены'), 'изменения не сохранились');
      await expectVisible(page.getByText('Старший менеджер E2E'), 'новая должность не отображается');

      await page.getByRole('button', { name: 'Изменить E-mail' }).click();
      const emailDialog = page.getByRole('dialog');
      const newEmail = `updated-${stamp}@example.test`;
      await emailDialog.getByLabel('E-mail').fill(newEmail);
      await emailDialog.getByRole('button', { name: 'Сохранить' }).click();
      await expectVisible(page.getByText(newEmail), 'новый e-mail не отображается');

      await page.getByRole('button', { name: 'Изменить логин' }).click();
      const loginDialog = page.getByRole('dialog');
      const newLogin = `e2e-staff-${stamp}`;
      await loginDialog.getByLabel('Логин').fill(newLogin);
      await loginDialog.getByRole('button', { name: 'Сохранить' }).click();
      await expectVisible(page.getByText('Логин изменён'), 'логин не изменён');
      await expectVisible(page.getByText(newLogin), 'новый логин не отображается');

      await page.getByRole('button', { name: 'Сбросить пароль' }).click();
      await page.getByRole('dialog').getByRole('button', { name: 'Сбросить пароль' }).click();
      await expectVisible(page.getByRole('heading', { name: 'Новый пароль' }), 'не показан новый пароль');
      assert((await page.locator('.password-box code').textContent()).trim().length >= 10, 'некорректный новый пароль');
      await page.getByRole('button', { name: 'Готово' }).click();

      await page.getByRole('button', { name: 'Завершить все сессии' }).click();
      await page.getByRole('dialog').getByRole('button', { name: 'Завершить сессии' }).click();
      await expectVisible(page.getByText('Все сессии сотрудника завершены'), 'сессии сотрудника не завершены');

      await page.getByRole('button', { name: 'Заблокировать' }).click();
      await page.getByRole('dialog').getByRole('button', { name: 'Заблокировать' }).click();
      await expectVisible(page.locator('.state', { hasText: 'Заблокирован' }), 'сотрудник не заблокирован');

      await page.getByRole('button', { name: 'Разблокировать' }).click();
      await page.getByRole('dialog').getByRole('button', { name: 'Разблокировать' }).click();
      await expectVisible(page.locator('.state', { hasText: 'Активен' }), 'сотрудник не разблокирован');

      await page.getByRole('button', { name: /Вся история/ }).click();
      const historyDialog = page.getByRole('dialog');
      await expectVisible(historyDialog.getByText('История профиля'), 'не открылась история профиля');
      await expectVisible(historyDialog.getByText('Разблокирован'), 'история сотрудника не загрузилась');
      await historyDialog.getByRole('button', { name: 'Закрыть' }).last().click();

      const clientName = `E2E Клиент сотрудника ${stamp}`;
      const createdClient = await fetch(`${API}/clients`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${ctx.session.token}` },
        body: JSON.stringify({
          name: clientName,
          company: 'E2E Staff Client LLC',
          email: `staff-client-${stamp}@example.test`,
          phone: `+7991${String(stamp).slice(-6)}`,
          manager_id: staffId
        })
      });
      assert(createdClient.ok, `не удалось создать клиента сотрудника: HTTP ${createdClient.status}`);

      await page.reload({ waitUntil: 'domcontentloaded' });
      await expectVisible(page.getByText(clientName), 'клиент сотрудника не появился в карточке');
      await page.getByRole('button', { name: /Все клиенты/ }).click();
      const clientsDialog = page.getByRole('dialog');
      await expectVisible(clientsDialog.getByText(clientName), 'модалка не показала клиента сотрудника');
      await clientsDialog.getByRole('button', { name: 'Закрыть' }).last().click();

      await page.goto(`${BASE}/#/staff`, { waitUntil: 'domcontentloaded' });
      await page.locator('.toolbar-menu-root [aria-haspopup="menu"]').click();
      await page.getByRole('menuitem', { name: 'Фильтры' }).click();
      const filtersDialog = page.getByRole('dialog');
      await filtersDialog.getByRole('button', { name: 'Роль' }).click();
      await filtersDialog.getByLabel('Менеджер', { exact: true }).check();
      await filtersDialog.getByLabel('Администратор', { exact: true }).check();
      await filtersDialog.getByRole('button', { name: 'Роль' }).click();
      await filtersDialog.getByRole('button', { name: 'Статусы' }).click();
      await filtersDialog.getByLabel('Активные', { exact: true }).check();
      await filtersDialog.getByRole('button', { name: 'Статусы' }).click();
      await filtersDialog.getByRole('button', { name: 'Город' }).click();
      await filtersDialog.getByLabel(city, { exact: true }).check();
      await filtersDialog.getByRole('button', { name: 'Город' }).click();
      await filtersDialog.getByRole('button', { name: 'Отдел' }).click();
      await filtersDialog.getByLabel('E2E отдел', { exact: true }).check();
      await filtersDialog.getByRole('button', { name: 'Отдел' }).click();
      await filtersDialog.getByRole('button', { name: 'Офис' }).click();
      await filtersDialog.getByLabel('E2E офис', { exact: true }).check();
      await filtersDialog.getByRole('button', { name: 'Офис' }).click();
      await filtersDialog.getByRole('button', { name: 'Должность' }).click();
      await filtersDialog.getByLabel('Старший менеджер E2E', { exact: true }).check();
      await filtersDialog.getByRole('button', { name: 'Должность' }).click();
      await filtersDialog.getByRole('button', { name: 'Применить' }).click();
      await expectVisible(
        page.getByText(name, { exact: true }),
        'фильтр по роли, статусу и городу не нашёл сотрудника'
      );
    }
  },
  {
    name: 'сотрудники: замещения вкладкой',
    role: 'admin',
    async run(page, ctx) {
      await page.goto(`${BASE}/#/staff`, { waitUntil: 'domcontentloaded' });
      await expectVisible(page.getByRole('heading', { name: 'Сотрудники' }), 'не открылся STAFF-LIST');
      assert(
        (await page.locator('a[href="#/substitutions"]').count()) === 0,
        'в навигации остался отдельный раздел замещений'
      );
      assert(
        (await page.getByRole('button', { name: 'Сотрудники' }).count()) === 0,
        'на вкладке сотрудников видна лишняя иконка'
      );

      await page.locator('.toolbar-menu-root [aria-haspopup="menu"]').click();
      await page.getByRole('menuitem', { name: 'Замещения' }).click();
      await expectVisible(
        page.getByRole('heading', { name: 'Замещения', exact: true }),
        'не открылась вкладка'
      );
      await page.locator('.toolbar-menu-root [aria-haspopup="menu"]').click();
      await expectVisible(
        page.getByRole('menuitemcheckbox', { name: 'Сортировка' }),
        'нет сортировки'
      );
      await page.getByRole('menuitem', { name: 'Поиск' }).click();
      await expectVisible(
        page.getByPlaceholder('Кто, заместитель, причина, даты'),
        'нет поиска по замещениям'
      );
      await page.getByRole('dialog').getByRole('button', { name: 'Отмена' }).click();
      await page.locator('.toolbar-menu-root [aria-haspopup="menu"]').click();
      await page.getByRole('menuitem', { name: 'Фильтры' }).click();
      const substitutionFilterDialog = page.getByRole('dialog');
      await expectVisible(
        substitutionFilterDialog.getByText('Статусы'),
        'в фильтре замещений нет статусов'
      );
      await expectVisible(
        substitutionFilterDialog.getByText('Кто отсутствует'),
        'в фильтре замещений нет отсутствующего'
      );
      await expectVisible(
        substitutionFilterDialog.getByText('Заместитель'),
        'в фильтре замещений нет заместителя'
      );
      await expectVisible(
        substitutionFilterDialog.getByText('Период с'),
        'в фильтре замещений нет периода'
      );
      await substitutionFilterDialog.getByRole('button', { name: 'Статусы' }).click();
      await substitutionFilterDialog.getByLabel('Активные', { exact: true }).check();
      await substitutionFilterDialog.getByRole('button', { name: 'Статусы' }).click();
      await substitutionFilterDialog.getByRole('button', { name: 'Применить' }).click();
      await expectVisible(
        page.getByRole('heading', { name: 'Замещения', exact: true }),
        'после применения фильтров вкладка замещений исчезла'
      );
      assert(
        (await page.getByRole('button', { name: 'Создать замещение' }).count()) === 0,
        'во вкладке замещений форма видна без запроса'
      );

      await page.locator('.toolbar-menu-root [aria-haspopup="menu"]').click();
      await page.getByRole('menuitem', { name: 'Новое замещение' }).click();
      await expectVisible(
        page.getByRole('heading', { name: 'Новое замещение' }),
        'не открылась страница нового замещения'
      );
      await expectVisible(
        page.getByText('STAFF-SUBST-NEW', { exact: true }),
        'у страницы нового замещения нет своего бейджа'
      );
      await expectVisible(
        page.getByRole('button', { name: 'Создать замещение' }),
        'нет формы замещения на странице'
      );
      await page.getByRole('button', { name: 'Отмена' }).click();
      await expectVisible(
        page.getByRole('heading', { name: 'Замещения', exact: true }),
        'после отмены не вернулись к списку замещений'
      );

      await page.goto(`${BASE}/#/staff`, { waitUntil: 'domcontentloaded' });
      await expectVisible(
        page.getByRole('heading', { name: 'Сотрудники', exact: true }),
        'не удалось вернуться к сотрудникам'
      );
      await expectVisible(
        page.locator('.tiles-grid .tile, .list .row:not(.row-head)').first(),
        'не вернулся список'
      );

      await page.goto(`${BASE}/#/substitutions`, { waitUntil: 'domcontentloaded' });
      await expectVisible(
        page.getByRole('heading', { name: 'Замещения', exact: true }),
        'старый адрес замещений не открылся'
      );
      await expectVisible(
        page.locator('.rail-nav button.current[aria-label="Группа «Организация»"]'),
        'в шапке не активен раздел сотрудников'
      );

      const headers = {
        Authorization: `Bearer ${ctx.session.token}`,
        'Content-Type': 'application/json'
      };
      const managerResponse = await fetch(`${API}/managers`, { headers });
      assert(managerResponse.ok, `не удалось получить сотрудников: HTTP ${managerResponse.status}`);
      const managers = (await managerResponse.json()).data.items;
      assert(managers.length >= 2, 'для замещения нужно минимум два сотрудника');

      const beforeResponse = await fetch(`${API}/substitutions`, { headers });
      assert(beforeResponse.ok, `не удалось получить замещения: HTTP ${beforeResponse.status}`);
      const previous = (await beforeResponse.json()).data;

      for (const substitution of previous) {
        if (
          substitution.is_active &&
          String(substitution.reason ?? '').startsWith('E2E edit substitution')
        ) {
          await fetch(`${API}/substitutions/${substitution.id}`, { method: 'DELETE', headers });
        }
      }

      const manager = managers[0];
      const substitute = managers.find((entry) => entry.id !== manager.id);
      const createResponse = await fetch(`${API}/substitutions`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          manager_id: manager.id,
          substitute_id: substitute.id,
          date_from: '2099-12-30',
          date_to: '2099-12-31',
          reason: 'E2E edit substitution'
        })
      });
      assert(createResponse.ok, `не удалось создать замещение: HTTP ${createResponse.status}`);
      const created = (await createResponse.json()).data.item;

      await page.goto(`${BASE}/#/substitutions`, { waitUntil: 'domcontentloaded' });
      await page.reload({ waitUntil: 'domcontentloaded' });
      await page.locator('.toolbar-menu-root [aria-haspopup="menu"]').click();
      await page.getByRole('menuitem', { name: 'Поиск' }).click();
      const substitutionSearch = page
        .getByRole('dialog')
        .getByPlaceholder('Кто, заместитель, причина, даты');
      await substitutionSearch.fill('E2E edit substitution');
      await substitutionSearch.press('Enter');
      await page.getByRole('button', { name: 'Редактировать замещение' }).first().click();

      await expectVisible(
        page.getByRole('heading', { name: 'Редактирование замещения' }),
        'не открылась страница редактирования замещения'
      );
      await expectVisible(
        page.getByText('STAFF-SUBST-EDIT', { exact: true }),
        'у страницы редактирования нет своего бейджа'
      );

      await page.getByLabel('Причина (необязательно)').fill('E2E edit substitution updated');
      await page.getByRole('button', { name: 'Сохранить' }).click();
      await expectVisible(page.getByText('Замещение сохранено'), 'замещение не сохранилось');

      await page.getByRole('button', { name: 'Удалить замещение' }).click();
      await expectVisible(
        page.getByRole('heading', { name: 'Замещения', exact: true }),
        'после удаления не вернулись к списку'
      );

      const afterResponse = await fetch(`${API}/substitutions`, { headers });
      const after = (await afterResponse.json()).data;
      assert(
        !after.some((substitution) => substitution.id === created.id),
        'удалённое замещение осталось в списке'
      );
    }
  },
  {
    name: 'сотрудники: ошибки полей',
    role: 'admin',
    async run(page) {
      await page.goto(`${BASE}/#/staff/new`, { waitUntil: 'domcontentloaded' });
      await page.getByLabel(/ФИО/).click();
      await page.getByLabel('E-mail *').click();
      await expectVisible(
        page.locator('label.field', { hasText: 'ФИО' }).locator('.error'),
        'ошибка обязательного поля не появилась после blur'
      );

      await page.getByLabel(/ФИО/).fill(`E2E Дубль ${Date.now()}`);
      await page.getByLabel('E-mail *').fill('admin@example.test');
      await page.getByRole('button', { name: 'Создать сотрудника' }).click();
      await expectVisible(
        page.locator('label.field', { hasText: 'E-mail' }).locator('.error'),
        'ошибка занятого e-mail не показана под полем'
      );
    }
  },
  {
    name: 'клиенты: перевод в сотрудника и обратно',
    role: 'admin',
    // Создаёт пользователя, удаление штатным API отсутствует.
    persistent: true,
    async run(page, ctx) {
      const token = ctx.session.token;
      const stamp = Date.now();
      const name = `E2E Конверсия ${stamp}`;
      const email = `convert-${stamp}@example.test`;
      const created = await fetch(`${API}/users`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ name, email, level: 5 })
      });
      assert(created.ok, `не удалось создать клиента для конвертации: HTTP ${created.status}`);
      const clientId = (await created.json()).data.id;

      const transferAttempt = await fetch(`${API}/clients/${clientId}/transfer`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({})
      });
      assert(
        transferAttempt.status === 422,
        `передача клиента должна быть отключена, получен HTTP ${transferAttempt.status}`
      );

      await page.goto(`${BASE}/#/clients/${clientId}`, { waitUntil: 'domcontentloaded' });
      const clientCardMenu = page.locator('.toolbar-actions [aria-haspopup="menu"]');
      await clientCardMenu.click();
      await page.getByRole('menuitem', { name: 'Сделать сотрудником' }).click();

      const toStaff = page.getByRole('dialog');
      await expectVisible(toStaff, 'не открылась модалка перевода в сотрудника');
      await expectVisible(
        toStaff.getByText('Связей, мешающих переводу, нет.'),
        'перевод клиента в сотрудника заблокирован'
      );
      await toStaff.getByRole('button', { name: 'Сделать сотрудником' }).click();
      await expectVisible(page.locator('h1', { hasText: name }), 'не открылась карточка сотрудника');
      await expectVisible(page.getByText('Менеджер'), 'роль сотрудника не отображается');

      await page.getByRole('button', { name: 'Сделать клиентом' }).click();
      const toClient = page.getByRole('dialog');
      await expectVisible(toClient, 'не открылась модалка перевода в клиента');
      await expectVisible(
        toClient.getByText('Связей, мешающих переводу, нет.'),
        'перевод сотрудника в клиента заблокирован'
      );
      await toClient.getByRole('button', { name: 'Сделать клиентом' }).click();
      await expectVisible(page.locator('h1', { hasText: name }), 'не открылась карточка клиента');
    }
  },
  {
    name: 'подсказки: не выходят за экран',
    role: 'admin',
    async run(page) {
      const checkTips = async (heading) => {
        await expectVisible(page.getByRole('heading', { name: heading }), `не открылась страница «${heading}»`);
        const triggers = page.getByRole('button', { name: 'Подсказка' });
        const count = await triggers.count();
        assert(count > 0, `на странице «${heading}» нет подсказок`);

        for (let index = 0; index < count; index += 1) {
          const trigger = triggers.nth(index);
          await trigger.scrollIntoViewIfNeeded();
          await trigger.click();
          const tooltip = page.getByRole('tooltip');
          await expectVisible(tooltip, `не открылась подсказка №${index + 1} на «${heading}»`);
          const box = await tooltip.evaluate((element) => {
            const rect = element.getBoundingClientRect();

            return {
              left: rect.left,
              top: rect.top,
              right: rect.right,
              bottom: rect.bottom,
              width: window.innerWidth,
              height: window.innerHeight
            };
          });

          assert(box.left >= -0.5, `подсказка №${index + 1} выходит слева на «${heading}»`);
          assert(box.top >= -0.5, `подсказка №${index + 1} выходит сверху на «${heading}»`);
          assert(box.right <= box.width + 0.5, `подсказка №${index + 1} выходит справа на «${heading}»`);
          assert(box.bottom <= box.height + 0.5, `подсказка №${index + 1} выходит снизу на «${heading}»`);

          await page.keyboard.press('Escape');
          await tooltip.waitFor({ state: 'detached' });
        }
      };

      await page.goto(`${BASE}/#/clients/new`, { waitUntil: 'domcontentloaded' });
      await checkTips('Новый клиент');
      await page.goto(`${BASE}/#/staff/new`, { waitUntil: 'domcontentloaded' });
      await checkTips('Новый сотрудник');
    }
  },
  {
    name: 'чат: чтение диалога',
    role: 'manager',
    async run(page) {
      await page.goto(`${BASE}/#/chat`, { waitUntil: 'domcontentloaded' });
      const thread = page.locator('.threads .thread').first();
      await expectVisible(thread, 'нет ни одного треда в чате');
      await thread.click();

      await expectVisible(page.locator('.messages'), 'не открылась история диалога');
      await expectVisible(page.locator('form.composer textarea'), 'нет поля ввода сообщения');
    }
  },
  {
    name: 'чат: редактирование и удаление своего сообщения и вложения',
    role: 'manager',
    async run(page) {
      await page.goto(`${BASE}/#/chat`, { waitUntil: 'domcontentloaded' });
      const thread = page.locator('.threads .thread').first();
      await expectVisible(thread, 'нет ни одного треда в чате');
      await thread.click();

      const composer = page.locator('form.composer textarea');
      await expectVisible(composer, 'нет поля ввода сообщения');

      await page.locator('.attach input').setInputFiles({
        name: 'e2e-chat.txt',
        mimeType: 'text/plain',
        buffer: Buffer.from('e2e chat edit/delete')
      });
      const marker = `e2e-${Date.now()}`;
      await composer.fill(marker);
      await page.locator('.send').click();

      const message = page.locator('.message.mine').last();
      await expectVisible(message.locator('.attachment'), 'вложение не появилось в сообщении');
      await expectVisible(
        message.getByRole('button', { name: 'Редактировать сообщение' }),
        'нет кнопки редактирования своего сообщения'
      );

      await message.getByRole('button', { name: 'Редактировать сообщение' }).click();
      await page.locator('.message-edit textarea').fill('');
      assert(
        await page.getByRole('button', { name: 'Сохранить' }).isDisabled(),
        'сохранение пустой правки не заблокировано'
      );
      await page.locator('.message-edit textarea').press('Escape');
      assert(
        (await page.locator('.message-edit').count()) === 0,
        'Escape не закрыл редактирование'
      );

      await page.locator('.message.mine').last().getByRole('button', { name: 'Редактировать сообщение' }).click();
      await page.locator('.message-edit textarea').fill(`${marker}-edited`);
      await page.getByRole('button', { name: 'Сохранить' }).click();
      await expectVisible(
        page.locator('.message.mine').last().locator('.edited'),
        'нет отметки об изменении сообщения'
      );

      const edited = page.locator('.message.mine').last();
      await edited.locator('.attachment-remove').click();
      const attachmentDialog = page.getByRole('dialog', { name: 'Удалить вложение?' });
      await expectVisible(attachmentDialog, 'нет подтверждения удаления вложения');
      await attachmentDialog.getByRole('button', { name: 'Удалить' }).click();
      await page.waitForTimeout(400);
      assert(
        (await page.locator('.message.mine').last().locator('.attachment').count()) === 0,
        'вложение осталось после удаления'
      );

      const finalMessage = page.locator('.message.mine').last();
      await finalMessage.getByRole('button', { name: 'Удалить сообщение' }).click();
      const messageDialog = page.getByRole('dialog', { name: 'Удалить сообщение?' });
      await expectVisible(messageDialog, 'нет подтверждения удаления сообщения');
      await messageDialog.getByRole('button', { name: 'Удалить' }).click();
      await page.waitForTimeout(400);
      assert(
        (await page.getByText(`${marker}-edited`, { exact: true }).count()) === 0,
        'сообщение осталось после удаления'
      );
    }
  },
  {
    name: 'склад: поиск и сортировка',
    role: 'manager',
    async run(page) {
      await page.goto(`${BASE}/#/stocks`, { waitUntil: 'domcontentloaded' });

      const search = page.locator('form.search input[type="search"]').first();
      await expectVisible(search, 'нет поля поиска на складе');
      await search.fill('Aster');
      await search.press('Enter');

      await expectVisible(page.getByText(/Смартфон Aster Game/).first(), 'поиск не вернул позиции');

      assert(
        (await page.getByRole('button', { name: /Фильтр/ }).count()) === 0,
        'фильтры на складе должны быть убраны'
      );

      await page.getByRole('button', { name: 'Сортировка' }).click();
      await page.getByRole('button', { name: 'Остаток: по убыванию' }).click();
      await page.getByRole('button', { name: 'Применить' }).click();
      await expectVisible(page.locator('.levels .level').first(), 'после смены сортировки пропали строки');
    }
  },
  {
    name: 'склад: вид и фильтры',
    role: 'admin',
    async run(page, ctx) {
      await fetch(`${API}/preferences/filters/stocks`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${ctx.session.token}` }
      });
      await page.goto(`${BASE}/#/stocks`, { waitUntil: 'domcontentloaded' });
      await expectVisible(page.locator('.levels .level').first(), 'не загрузился список склада');

      await page.locator('.toolbar-menu-root [aria-haspopup="menu"]').click();
      await page.getByRole('menuitemcheckbox', { name: 'Вид' }).click();

      const viewDialog = page.getByRole('dialog');
      // Radio визуально перекрыт подписью внутри label — кликаем по label,
      // как это делает пользователь.
      await viewDialog.locator('label.view-mode-card', { hasText: 'Плитка' }).click();
      assert(
        await viewDialog.getByRole('radio', { name: 'Плитка', exact: true }).isChecked(),
        'не выбрался вид «Плитка»'
      );
      await viewDialog.getByRole('button', { name: 'Закрыть' }).click();
      await expectVisible(page.locator('.levels.tiles'), 'не переключился вид на плитку');

      await page.locator('.toolbar-menu-root [aria-haspopup="menu"]').click();
      await page.getByRole('menuitem', { name: 'Фильтры' }).click();
      const dialog = page.getByRole('dialog');
      await dialog.getByRole('button', { name: 'Статусы' }).click();
      const inactiveBox = dialog.getByRole('checkbox', {
        name: 'Деактивированные',
        exact: true
      });
      await inactiveBox.uncheck();
      assert(!(await inactiveBox.isChecked()), 'не снялся статус «Деактивированные»');
      await dialog.getByRole('button', { name: 'Статусы' }).click();
      // «Условие» — MultiSelect, а не нативный select.
      await dialog.getByRole('button', { name: /Условие/ }).click();
      await dialog.getByRole('checkbox', { name: 'Больше', exact: true }).check();
      await dialog.getByRole('button', { name: /Условие/ }).click();
      await dialog.getByLabel('Количество').fill('0');
      assert((await dialog.getByLabel('Количество').inputValue()) === '0', 'не задано значение остатка');

      const requestPromise = page.waitForRequest((request) =>
        request.url().includes('/api/v2/stocks/levels?')
      );

      await dialog.getByRole('button', { name: 'Применить' }).click();
      const requestUrl = new URL((await requestPromise).url());

      assert(requestUrl.searchParams.get('active') === 'active', 'в запрос не попал фильтр по статусу');
      assert(requestUrl.searchParams.get('qty_op') === 'gt', 'в запрос не попал фильтр по остатку');
      assert(requestUrl.searchParams.get('qty') === '0', 'в запрос не попало значение остатка');

      await expectVisible(page.locator('.levels.tiles'), 'не переключился вид на плитку');
    }
  },
  {
    name: 'склады: список и шапка',
    role: 'admin',
    async run(page) {
      await page.goto(`${BASE}/#/stocks`, { waitUntil: 'domcontentloaded' });
      await expectVisible(page.getByRole('heading', { name: 'Номенклатура' }), 'не открылась номенклатура');
      assert(
        (await page.getByRole('link', { name: 'Склады' }).count()) === 0,
        'склады остались отдельным пунктом навигации'
      );
      const toolbarLabels = await page
        .locator('.filter-icons button')
        .evaluateAll((buttons) => buttons.map((button) => button.getAttribute('aria-label')));
      const priceTypesIndex = toolbarLabels.indexOf('Управление типами цен');
      if (priceTypesIndex >= 0) {
        assert(
          toolbarLabels[priceTypesIndex + 1] === 'Управление складами',
          'иконка управления складами не стоит рядом с типами цен'
        );
      }
      await page.getByRole('button', { name: 'Управление складами' }).click();
      await expectVisible(
        page.getByRole('heading', { name: 'Управление складами' }),
        'не открылось управление складами'
      );
      await expectVisible(
        page.getByRole('button', { name: 'Назад к номенклатуре' }),
        'нет возврата к номенклатуре'
      );
      await expectVisible(page.locator('.levels .level').first(), 'не загрузился список складов');
      await expectVisible(
        page.locator('.levels-head .levels-head-cell').first(),
        'не показана шапка списка складов'
      );

      assert(
        (await page.locator('form.search input[type="search"]').count()) === 0,
        'на странице складов остался поиск'
      );
      assert(
        (await page.getByRole('button', { name: 'Сортировка' }).count()) === 0,
        'на странице складов осталась сортировка'
      );
      assert(
        (await page.getByRole('button', { name: /^Вид/ }).count()) === 0,
        'на странице складов осталась настройка вида'
      );
    }
  },
  {
    name: 'склад: типы номенклатуры',
    role: 'admin',
    async run(page) {
      const stamp = Date.now();
      const title = `E2E Тип ${stamp}`;
      const updatedTitle = `${title} обновлён`;

      await page.goto(`${BASE}/#/stocks`, { waitUntil: 'domcontentloaded' });
      await page.getByRole('button', { name: 'Управление типами номенклатуры' }).click();
      await expectVisible(
        page.getByRole('heading', { name: 'Типы номенклатуры' }),
        'не открылась страница типов номенклатуры'
      );
      await expectVisible(
        page.locator('.rail-nav button.current[aria-label="Группа «Склад»"]'),
        'в шапке не подсвечена иконка «Номенклатура»'
      );

      await page.getByRole('button', { name: 'Добавить тип' }).click();
      await expectVisible(
        page.getByRole('heading', { name: 'Новый тип номенклатуры' }),
        'не открылась страница создания типа'
      );
      await page.getByLabel('Название').fill(title);
      await page.getByLabel('Описание').fill('Тип из e2e');
      await page.getByRole('button', { name: 'Создать тип' }).click();
      await expectVisible(page.getByText(title), 'созданный тип не появился в списке');

      const row = page.locator('tr', { hasText: title });
      await row.getByRole('link', { name: title }).click();
      await expectVisible(
        page.getByRole('heading', { name: 'Редактировать тип номенклатуры' }),
        'не открылась страница редактирования типа'
      );
      await page.getByLabel('Название').fill(updatedTitle);
      await page.getByRole('button', { name: 'Сохранить' }).click();
      await expectVisible(page.getByText('Изменения сохранены'), 'изменения типа не сохранились');

      await page.getByRole('button', { name: 'Удалить тип' }).click();
      await expectVisible(
        page.getByRole('heading', { name: 'Типы номенклатуры' }),
        'после удаления не открылся список типов'
      );
      await page.getByText(updatedTitle).waitFor({ state: 'detached' });
    }
  },
  {
    name: 'склад: типы цен',
    role: 'admin',
    async run(page, ctx) {
      const stamp = Date.now();
      const title = `E2E цена ${stamp}`;
      const updatedTitle = `${title} опт`;
      const description = `Условия типа ${stamp}`;
      const updatedDescription = `${description} обновлено`;
      const publicTypes = async () => {
        const response = await fetch(`${API}/price-types`, {
          headers: { Authorization: `Bearer ${ctx.session.token}` }
        });
        assert(response.ok, `не удалось получить доступные типы цен: HTTP ${response.status}`);
        return (await response.json()).data.items;
      };

      // Кнопка «Управление типами цен» скрыта, когда модуль цен не настроен,
      // поэтому проверяем сам маршрут справочника.
      await page.goto(`${BASE}/#/stocks/price-types`, { waitUntil: 'domcontentloaded' });
      await expectVisible(page.getByRole('heading', { name: 'Типы цен' }), 'не открылись типы цен');

      await page.getByRole('button', { name: 'Добавить тип цен' }).click();
      await expectVisible(
        page.getByRole('heading', { name: 'Новый тип цен' }),
        'не открылась форма создания типа цен'
      );
      await page.getByLabel('Название').fill(title);
      await page.getByLabel('Описание').fill(description);
      await page.getByRole('button', { name: 'Создать тип' }).click();
      await expectVisible(page.getByText(title), 'созданный тип цен не появился в списке');
      await expectVisible(page.getByText(description), 'описание типа цен не появилось в списке');

      const row = page.locator('tr', { hasText: title });
      assert((await row.locator('code').count()) === 1, 'в строке типа цен нет кода');
      await row.getByRole('link', { name: title }).click();
      await expectVisible(
        page.getByRole('heading', { name: 'Редактирование типа цен' }),
        'не открылась форма редактирования типа цен'
      );
      await expectVisible(page.getByText('Использование'), 'нет блока использования типа цен');
      assert(
        (await page.getByLabel('Описание').inputValue()) === description,
        'описание типа цен не загрузилось в форму'
      );

      await page.getByLabel('Название').fill(updatedTitle);
      await page.getByLabel('Описание').fill(updatedDescription);
      const available = page.locator('.availability input[type="checkbox"]');
      await available.uncheck();
      await page.getByRole('button', { name: 'Сохранить' }).click();
      await expectVisible(page.getByText('Тип цен сохранён'), 'тип цен не сохранился');
      assert(
        (await page.getByLabel('Описание').inputValue()) === updatedDescription,
        'описание типа цен не сохранилось'
      );
      assert(
        !(await publicTypes()).some((item) => item.title === updatedTitle),
        'выключенный тип цен остался в выборе'
      );

      await available.check();
      await page.getByRole('button', { name: 'Сохранить' }).click();
      await expectVisible(
        page.getByText('Тип цен сохранён'),
        'тип цен не включён обратно'
      );
      assert(
        (await publicTypes()).some((item) => item.title === updatedTitle),
        'включённый тип цен не вернулся в выбор'
      );

      await page.getByRole('button', { name: 'Удалить тип цен' }).click();
      await expectVisible(page.getByRole('heading', { name: 'Типы цен' }), 'не вернулись к списку');
      await page.getByText(updatedTitle).waitFor({ state: 'detached' });
    }
  },
  {
    name: 'склад: тип — две колонки и состав',
    role: 'admin',
    async run(page, ctx) {
      const response = await fetch(`${API}/admin/item-types`, {
        headers: { Authorization: `Bearer ${ctx.session.token}` }
      });
      assert(response.ok, `не удалось получить типы: HTTP ${response.status}`);
      const types = (await response.json()).data.types;
      const type = types.find((item) => (item.positions_count ?? 0) > 0);
      assert(type, 'нет типа с позициями для проверки');

      await page.goto(`${BASE}/#/stocks/types/${type.id}`, { waitUntil: 'domcontentloaded' });
      await expectVisible(
        page.getByRole('heading', { name: 'Редактировать тип номенклатуры' }),
        'не открылась карточка типа'
      );
      await expectVisible(page.getByRole('heading', { name: 'Состав типа' }), 'нет блока состава');
      assert(
        (await page.locator('.layout > .card').count()) === 2,
        'карточка типа должна быть в две колонки'
      );

      await page.getByRole('button', { name: /Все позиции типа/ }).click();
      const dialog = page.getByRole('dialog');
      await expectVisible(dialog.getByText('Все позиции типа'), 'не открылась модалка состава');
      const expected = Math.min(20, type.positions_count);
      assert(
        (await dialog.locator('tbody tr').count()) === expected,
        `в модалке должно быть ${expected} строк`
      );

      if (type.positions_count > 20) {
        await dialog.getByRole('button', { name: 'Страница 2' }).click();
        const remaining = Math.min(20, type.positions_count - 20);
        assert(
          (await dialog.locator('tbody tr').count()) === remaining,
          `на второй странице должно быть ${remaining} строк`
        );
      }
    }
  },
  {
    name: 'склад: группа — две колонки и состав',
    role: 'admin',
    async run(page, ctx) {
      const headers = { Authorization: `Bearer ${ctx.session.token}` };
      const response = await fetch(`${API}/admin/item-groups`, { headers });

      assert(response.ok, `не удалось получить группы: HTTP ${response.status}`);
      const groups = (await response.json()).data.items;
      let group = groups.find((item) => (item.positions_count ?? 0) > 0);
      let createdGroupId = null;

      try {
        if (!group) {
          // В демо-наборе группы могут быть не настроены — создаём пустую.
          const created = await fetch(`${API}/admin/item-groups`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', ...headers },
            body: JSON.stringify({ title: `E2E Группа ${Date.now()}`, description: '', enabled: true })
          });

          assert(created.ok, `не удалось создать группу: HTTP ${created.status}`);
          group = (await created.json()).data.group;
          createdGroupId = Number(group?.id);

          assert(createdGroupId > 0, 'созданная группа не появилась в API');
        }

        const appResponse = await fetch(`${API}/settings/app`, { headers });

        assert(appResponse.ok, `не удалось получить настройки: HTTP ${appResponse.status}`);

        if ((await appResponse.json()).data.groups_configured !== true) {
          // Без включённого модуля групп карточка недоступна по дизайну —
          // проверяем, что данные группы есть, и завершаем сценарий.
          assert(Number(group.id) > 0, 'созданная группа не появилась в API');

          return;
        }

        await page.goto(`${BASE}/#/stocks/groups/${group.id}`, { waitUntil: 'domcontentloaded' });
        await expectVisible(
          page.getByRole('heading', { name: 'Редактирование группы номенклатуры' }),
          'не открылась карточка группы'
        );
        await expectVisible(page.getByRole('heading', { name: 'Состав группы' }), 'нет блока состава');
        assert(
          (await page.locator('.layout > .card').count()) === 2,
          'карточка группы должна быть в две колонки'
        );
        const deleteButton = page.getByRole('button', { name: 'Удалить группу' });
        const positions = group.positions_count ?? 0;

        assert(
          (await deleteButton.isDisabled()) === (positions > 0),
          'кнопка удаления должна быть доступна только для пустой группы'
        );

        if (positions > 0) {
          await page.getByRole('button', { name: /Все позиции группы/ }).click();
          const dialog = page.getByRole('dialog');
          await expectVisible(dialog.getByText('Все позиции группы'), 'не открылась модалка состава');
          const expected = Math.min(20, positions);
          assert(
            (await dialog.locator('tbody tr').count()) === expected,
            `в модалке должно быть ${expected} строк`
          );

          if (positions > 20) {
            await dialog.getByRole('button', { name: 'Страница 2' }).click();
            const remaining = Math.min(20, positions - 20);
            assert(
              (await dialog.locator('tbody tr').count()) === remaining,
              `на второй странице должно быть ${remaining} строк`
            );
          }
        }
      } finally {
        if (createdGroupId !== null) {
          const removed = await fetch(`${API}/admin/item-groups/${createdGroupId}`, {
            method: 'DELETE',
            headers
          });

          assert(removed.ok, `удаление тестовой группы: HTTP ${removed.status}`);
          const after = await fetch(`${API}/admin/item-groups`, { headers });
          const remaining = (await after.json()).data.items.some(
            (item) => Number(item.id) === createdGroupId
          );

          assert(!remaining, 'созданная тестовая группа не удалена');
        }
      }
    }
  },
  {
    name: 'отчёты: переключение вкладок',
    role: 'manager',
    async run(page) {
      await page.goto(`${BASE}/#/reports`, { waitUntil: 'domcontentloaded' });
      await expectVisible(page.getByText('Создано за период'), 'не загрузились плитки отчёта');

      await page.getByRole('button', { name: 'По складам' }).click();
      await expectVisible(
        page.getByText('По складам — остатки и реализация').first(),
        'вкладка «По складам» не отрисовалась'
      );

      await page.getByRole('button', { name: 'Динамика' }).click();
      await expectVisible(page.getByText(/Динамика/).first(), 'вкладка «Динамика» не отрисовалась');

      await page.getByRole('button', { name: 'По статусам' }).click();
      await expectVisible(page.getByText('Доля'), 'в «По статусам» нет столбца «Доля»');
    }
  },
  {
    name: 'отчёты: поиски номенклатуры',
    role: 'admin',
    async run(page) {
      await page.goto(`${BASE}/#/reports`, { waitUntil: 'domcontentloaded' });
      await expectVisible(page.getByText('Создано за период'), 'не загрузились плитки отчёта');

      await page.getByRole('button', { name: 'Поиски номенклатуры' }).click();
      await expectVisible(page.getByText('Частые запросы'), 'не открылась вкладка поисков');
      await expectVisible(page.getByText('Последние поиски'), 'нет списка последних поисков');

      await page.goto(`${BASE}/#/settings`, { waitUntil: 'domcontentloaded' });
      await expectVisible(page.locator('.settings-nav'), 'не открылись настройки');
      const adminTabs = page.locator('.settings-nav');
      assert(
        (await adminTabs.getByRole('button', { name: 'Поиски номенклатуры' }).count()) === 0,
        'вкладка поисков осталась в настройках'
      );
      assert(
        (await adminTabs.getByRole('button', { name: 'Справочники' }).count()) === 0,
        'вкладка справочников осталась в настройках'
      );
    }
  },
  {
    name: 'заявки: пустое состояние при фильтрах',
    role: 'manager',
    async run(page) {
      await page.goto(`${BASE}/#/requests`, { waitUntil: 'domcontentloaded' });
      await expectVisible(
        page.locator('.levels .card, .tiles .tile').first(),
        'не загрузился список заявок'
      );

      await page.locator('.toolbar-menu-root [aria-haspopup="menu"]').click();
      await page.getByRole('menuitem', { name: 'Фильтры' }).click();
      const dates = page.locator('[role="dialog"] .view-period input[type="date"]');
      await dates.nth(0).fill('2000-01-01');
      await dates.nth(1).fill('2000-01-31');
      await page.getByRole('dialog').getByRole('button', { name: 'Применить' }).click();

      const title = page.locator('.empty-title');
      await expectVisible(title, 'нет сообщения «Заявки не найдены»');
      assert(
        (await title.textContent()).trim() === 'Заявки не найдены',
        'неверный заголовок пустого состояния'
      );
      await expectVisible(
        page.getByRole('button', { name: 'Сбросить фильтры' }),
        'нет кнопки сброса фильтров'
      );

      await page.getByRole('button', { name: 'Сбросить фильтры' }).click();
      await expectVisible(
        page.locator('.levels .card, .tiles .tile').first(),
        'после сброса фильтров список не вернулся'
      );
    }
  },
  {
    name: 'заявки: фильтры по статусу, просрочке, менеджеру и клиенту',
    role: 'manager',
    async run(page, ctx) {
      const headers = { Authorization: `Bearer ${ctx.session.token}` };
      const [statusesResponse, requestsResponse] = await Promise.all([
        fetch(`${API}/request-statuses`, { headers }),
        fetch(`${API}/requests?limit=30`, { headers })
      ]);
      assert(statusesResponse.ok, `не удалось загрузить статусы: HTTP ${statusesResponse.status}`);
      assert(requestsResponse.ok, `не удалось загрузить заявки: HTTP ${requestsResponse.status}`);

      const status = (await statusesResponse.json()).data[0];
      assert(status, 'нет статусов для проверки фильтра');
      const requestWithClient = (await requestsResponse.json()).data.items.find(
        (item) => item.client !== null && item.client.name !== ''
      );
      assert(requestWithClient, 'нет заявки с клиентом для проверки фильтра');

      const client = requestWithClient.client;

      await page.goto(`${BASE}/#/requests`, { waitUntil: 'domcontentloaded' });
      await page.locator('.toolbar-menu-root [aria-haspopup="menu"]').click();
      await page.getByRole('menuitem', { name: 'Фильтры' }).click();

      const dialog = page.getByRole('dialog');
      await dialog.getByRole('button', { name: 'Статусы' }).click();
      await dialog.getByRole('checkbox', { name: status.title, exact: true }).click();
      await dialog.getByRole('button', { name: 'Статусы' }).click();
      await dialog.getByRole('button', { name: 'Просрочка' }).click();
      await dialog.getByRole('checkbox', { name: 'Без просрочки', exact: true }).click();
      await dialog.getByRole('button', { name: 'Просрочка' }).click();
      await dialog.getByRole('button', { name: 'Менеджеры' }).click();
      await dialog.getByRole('checkbox', { name: 'В работе у меня', exact: true }).click();
      await dialog.getByRole('button', { name: 'Менеджеры' }).click();
      await dialog.getByLabel('Клиент').fill(client.name);
      await dialog.locator('.cf-item').filter({ hasText: client.name }).first().click();

      const requestPromise = page.waitForRequest(
        (request) =>
          request.url().includes('/api/v2/requests?') &&
          request.url().includes('statuses=') &&
          request.url().includes('client_id=')
      );

      await dialog.getByRole('button', { name: 'Применить' }).click();
      const requestUrl = new URL((await requestPromise).url());

      assert(
        requestUrl.searchParams.get('statuses') === status.code,
        'в запрос не попал фильтр по статусу'
      );
      assert(requestUrl.searchParams.get('overdue') === 'no', 'в запрос не попал фильтр по просрочке');
      assert(
        requestUrl.searchParams.get('manager_scopes') === 'mine',
        'в запрос не попал фильтр по менеджеру'
      );
      assert(
        requestUrl.searchParams.get('client_id') === String(client.id),
        'в запрос не попал фильтр по клиенту'
      );
    }
  },
  {
    name: 'настройки: модули — группы прав',
    role: 'admin',
    async run(page) {
      await page.goto(`${BASE}/#/settings`, { waitUntil: 'domcontentloaded' });
      await page.locator('.settings-nav').getByRole('button', { name: 'Модули', exact: true }).click();
      await expectVisible(
        page.locator('.settings-nav-child', { hasText: 'Заявки' }).first(),
        'в меню модулей нет заявок'
      );
      await page.locator('.settings-nav-child', { hasText: 'Заявки' }).first().click();

      const card = page.locator('.module-card').filter({ hasText: 'Заявки' }).first();
      await expectVisible(card, 'нет карточки модуля «Заявки»');
      await expectVisible(
        card.getByText('Замещения и управление чужими заявками', { exact: true }),
        'нет группы замещений и управления чужими заявками'
      );
      await expectVisible(card.getByText('Создание заявок', { exact: true }), 'нет группы создания');
      assert(
        (await card.getByRole('button', { name: 'Создание заявок' }).count()) > 0,
        'у группы создания нет выбора ролей'
      );
    }
  },
  {
    name: 'админ: журнал — русские подписи',
    role: 'admin',
    async run(page) {
      await page.goto(`${BASE}/#/requests`, { waitUntil: 'domcontentloaded' });
      await page.getByRole('button', { name: 'Группа «Система»' }).click();
      await page.getByRole('link', { name: 'Журнал аудита' }).click();
      await expectVisible(page.getByRole('heading', { name: 'Журнал' }), 'не открылся журнал');

      await expectVisible(page.getByText('Вход в систему').first(), 'журнал без русской подписи действия');
      await expectVisible(page.getByText('auth.login').first(), 'журнал без английского кода действия');

      await page.goto(`${BASE}/#/settings`, { waitUntil: 'domcontentloaded' });
      await expectVisible(page.locator('.settings-nav'), 'не открылись настройки');
      assert(
        (await page
          .locator('.settings-nav')
          .getByRole('button', { name: 'Журнал' })
          .count()) === 0,
        'вкладка журнала осталась в настройках'
      );
    }
  },
  {
    name: 'настройки: вкладки с иконками',
    role: 'admin',
    async run(page) {
      await page.goto(`${BASE}/#/settings`, { waitUntil: 'domcontentloaded' });
      await expectVisible(page.locator('.settings-nav'), 'не открылись настройки');

      const nav = page.locator('.settings-nav');
      const items = nav.locator('.settings-nav-item');
      await expectVisible(
        nav.getByRole('link', { name: 'База данных' }),
        'нет раздела «База данных»'
      );
      assert(
        (await items.locator('svg').count()) >= (await items.count()),
        'не у всех разделов есть иконки'
      );
      assert((await items.first().innerText()).trim() === 'Модули', 'у раздела нет подписи');
      assert((await items.count()) === 6, 'ожидалось шесть основных разделов');
      assert(
        (await nav.getByRole('button', { name: 'Параметры работы' }).count()) === 0,
        'устаревший раздел «Параметры работы» остался'
      );
      assert(
        (await nav.getByRole('button', { name: 'Типы цен' }).count()) === 0,
        'раздел типов цен остался в настройках'
      );
      assert(
        (await nav.getByRole('button', { name: 'Роли', exact: true }).count()) === 0,
        'раздел «Роли» всё ещё показан'
      );

      await page.goto(`${BASE}/#/organization`, { waitUntil: 'domcontentloaded' });
      await expectVisible(
        page.getByRole('heading', { name: 'Брендинг и реквизиты' }),
        'не открылись настройки организации'
      );
      await expectVisible(
        page.getByLabel(/^Описание системы/),
        'нет поля описания системы'
      );
      await expectVisible(
        page.getByLabel('Наименование или ФИО'),
        'нет поля наименования организации'
      );
      await expectVisible(
        page.getByLabel(/^Реквизиты/),
        'нет поля реквизитов'
      );
      assert(
        (await page.getByRole('heading', { name: 'Параметры работы' }).count()) === 0,
        'устаревшая вкладка «Параметры работы» появилась'
      );
      await expectVisible(
        page.getByRole('button', { name: 'Сохранить' }).first(),
        'нет кнопки сохранения общих настроек'
      );
      assert(
        (await page.getByText('Корзина (добавление номенклатуры и оформление)').count()) === 0,
        'отдельный модуль «Корзина» всё ещё показан'
      );

      await page.goto(`${BASE}/#/settings/modules`, { waitUntil: 'domcontentloaded' });
      await expectVisible(nav.getByRole('button', { name: 'Модули', exact: true }), 'нет меню модулей');
      await expectVisible(
        nav.locator('.settings-nav-child').first(),
        'в меню модулей нет разделов'
      );
      await nav.locator('.settings-nav-child').first().click();
      await expectVisible(
        page.getByRole('heading', { name: 'Группы доступа' }),
        'в модуле нет групп доступа'
      );
      assert((await page.locator('button.trigger').count()) > 0, 'нет мультисписков ролей в модулях');
      await page.getByRole('button', { name: 'Подсказка' }).first().click();
      await expectVisible(
        page.getByRole('tooltip'),
        'не открылся хелпер по клику'
      );
      await expectVisible(
        nav.getByRole('link', { name: 'Документы', exact: true }),
        'нет раздела «Документы»'
      );

      await nav.getByRole('button', { name: 'Почта', exact: true }).click();
      await expectVisible(
        nav.getByRole('link', { name: 'SMTP', exact: true }),
        'в меню почты нет SMTP'
      );
      await nav.getByRole('link', { name: 'SMTP', exact: true }).click();
      await expectVisible(page.getByRole('heading', { name: 'SMTP' }), 'не открылась вкладка SMTP');

      await nav.getByRole('link', { name: 'Шаблоны писем' }).click();
      await expectVisible(
        page.getByRole('heading', { name: 'Шаблоны писем' }),
        'не открылась вкладка шаблонов'
      );

      await nav.getByRole('link', { name: 'Расписание отчётов' }).click();
      await expectVisible(
        page.getByRole('heading', { name: 'Расписание отчётов' }),
        'не открылась вкладка расписаний'
      );

      await nav.getByRole('link', { name: 'Очередь отправки' }).click();
      await expectVisible(
        page.getByRole('heading', { name: 'Очередь отправки' }),
        'не открылась вкладка очереди'
      );
      await expectVisible(
        page.getByRole('button', { name: 'Очистить' }),
        'нет кнопки очистки очереди'
      );

      await nav.getByRole('link', { name: 'База данных', exact: true }).click();
      await expectVisible(
        page.getByRole('heading', { name: 'База данных' }),
        'не открылась вкладка базы данных'
      );
    }
  },
  {
    name: 'журнал: доступ только у админов',
    role: 'manager',
    async run(page) {
      await page.goto(`${BASE}/#/requests`, { waitUntil: 'domcontentloaded' });
      await expectVisible(page.locator('nav.rail-nav'), 'не загрузилась шапка');

      assert(
        (await page.getByRole('link', { name: 'Журнал аудита' }).count()) === 0,
        'ссылка на журнал видна обычному менеджеру'
      );

      await page.goto(`${BASE}/#/admin/audit`, { waitUntil: 'domcontentloaded' });
      await expectVisible(
        page.getByRole('heading', { name: 'Страница не найдена' }),
        'менеджеру открылся журнал по прямому адресу'
      );
    }
  },
  {
    name: 'безопасность: клиент не меняет мета заявки и не читает фото номенклатуры',
    role: 'client',
    async run(page, ctx) {
      const token = ctx.session.token;
      const api = async (method, path, body) => {
        const response = await fetch(`${API}${path}`, {
          method,
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
          body: body ? JSON.stringify(body) : undefined
        });
        let json = null;
        try {
          json = await response.json();
        } catch {
          // не JSON — не важно для этих проверок
        }
        return { status: response.status, json };
      };

      const list = (await api('GET', '/requests?limit=30')).json.data.items;
      let target = null;

      for (const item of list) {
        const detail = (await api('GET', `/requests/${item.id}`)).json.data;

        if (detail.can?.cancel === true) {
          target = { id: item.id, version: detail.request.version };
          assert(
            (detail.assignments ?? []).length === 0,
            'клиент получает список передач заявки'
          );
          assert(
            (detail.history ?? []).every((row) => (row.comment ?? '') === ''),
            'клиент получает внутренние комментарии истории'
          );
          break;
        }
      }

      assert(target, 'не найдена незавершённая заявка клиента для проверки');

      const priority = await api('POST', `/requests/${target.id}/meta`, {
        priority: 3,
        version: target.version
      });
      assert(priority.status === 403, `клиент не должен менять важность (получено ${priority.status})`);

      const subject = await api('POST', `/requests/${target.id}/meta`, {
        subject: 'e2e-forbidden',
        version: target.version
      });
      assert(subject.status === 403, `клиент не должен менять тему (получено ${subject.status})`);

      const createClient = await api('POST', '/clients', { name: 'forbidden-client' });
      assert(
        createClient.status === 403,
        `клиент не должен создавать клиентов (получено ${createClient.status})`
      );

      await page.goto(`${BASE}/#/clients/new`, { waitUntil: 'domcontentloaded' });
      await expectVisible(
        page.getByRole('heading', { name: 'Страница не найдена' }),
        'клиенту не должен открываться маршрут создания клиента'
      );

      const staffList = await api('GET', '/users?scope=staff');
      assert(staffList.status === 403, `клиент не должен видеть сотрудников (получено ${staffList.status})`);

      await page.goto(`${BASE}/#/staff`, { waitUntil: 'domcontentloaded' });
      await expectVisible(
        page.getByRole('heading', { name: 'Страница не найдена' }),
        'клиенту не должен открываться раздел сотрудников'
      );

      const photo = await fetch(`${API}/stocks/photos/1`, {
        headers: { Authorization: `Bearer ${token}` }
      });
      assert(photo.status === 403, `клиент не должен получать фото номенклатуры (получено ${photo.status})`);
    }
  },
  {
    name: 'req: закрытая заявка только для чтения',
    role: 'manager',
    async run(page, ctx) {
      const token = ctx.session.token;
      const api = async (method, path, body) => {
        const response = await fetch(`${API}${path}`, {
          method,
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
          body: body ? JSON.stringify(body) : undefined
        });

        return { status: response.status, json: await response.json().catch(() => null) };
      };

      const list = await api('GET', '/requests?per_page=50');
      assert(list.status === 200, `не удалось получить список заявок (${list.status})`);

      const closed = (list.json?.data?.items ?? []).find((item) => item.status.is_final);
      assert(closed, 'нет закрытой заявки для проверки (нужны демо-данные)');

      const detail = await api('GET', `/requests/${closed.id}`);
      assert(detail.json?.data?.can?.closed === true, 'API не помечает заявку закрытой');

      const comment = await api('POST', `/requests/${closed.id}/comments`, { body: 'e2e' });
      assert(
        comment.status === 422 && comment.json?.error?.code === 'final_status',
        `комментарий в закрытую заявку не заблокирован (${comment.status})`
      );

      const activity = await api('POST', `/requests/${closed.id}/activities`, {
        type: 'custom',
        subject: 'e2e'
      });
      assert(
        activity.status === 422 && activity.json?.error?.code === 'final_status',
        `событие в закрытую заявку не заблокировано (${activity.status})`
      );

      const files = await api('GET', `/requests/${closed.id}/attachments`);
      assert(files.json?.data?.can_upload === false, 'загрузка файлов в закрытую заявку не заблокирована');

      const thread = detail.json?.data?.chat?.thread_id ?? 0;

      if (thread > 0) {
        const message = await api('POST', `/chat/threads/${thread}/messages`, {
          body: 'e2e',
          request_id: closed.id
        });
        assert(
          message.status === 422 && message.json?.error?.code === 'final_status',
          `сообщение в чат закрытой заявки не заблокировано (${message.status})`
        );
      }

      await page.goto(`${BASE}/#/requests/${closed.id}`, { waitUntil: 'domcontentloaded' });
      await expectVisible(page.getByText('Закрыта').first(), 'нет статуса «Закрыта» в карточке');

      await openReqTab(page, /^История/);
      await page.waitForTimeout(800);
      assert(
        (await page.locator('.event-composer-card form').count()) === 0,
        'форма события доступна в закрытой заявке'
      );

      await openReqTab(page, /^Файлы/);
      await page.waitForTimeout(800);
      assert(
        (await page.locator('.files-upload-form').count()) === 0,
        'загрузка файлов доступна в закрытой заявке'
      );

      await openReqTab(page, 'Чат');
      await page.waitForTimeout(800);
      assert(
        (await page.locator('.chat-form').count()) === 0,
        'форма чата доступна в закрытой заявке'
      );
    }
  },
  {
    name: 'Мобильный клиент: список заявок и карточка',
    role: 'client',
    mobile: true,
    async run(page, ctx) {
      await page.goto(`${BASE}/#/requests`, { waitUntil: 'domcontentloaded' });
      await expectVisible(page.locator('nav.mobile-nav'), 'на мобильном нет нижней навигации');
      assert(
        !(await page.locator('nav.rail-nav').isVisible()),
        'на мобильном видна десктопная навигация'
      );

      // Заявки здесь не создаём: DELETE /requests/{id} отсутствует,
      // поэтому тестовая заявка оставалась бы в БД после прогона.
      const tile = page.locator('main .tile, main .row-link').first();
      await expectVisible(tile, 'у клиента нет заявок в списке');
      await tile.click();

      const hash = await page.evaluate(() => location.hash);
      assert(/^#\/requests\/\d+/.test(hash), `не открылась карточка заявки (${hash})`);
      await expectVisible(page.locator('h1').first(), 'в карточке нет заголовка');

      if ((await page.locator('.items-card .it-row:not(.it-head)').count()) > 0) {
        const layout = await page.evaluate(() => {
          const row = document.querySelector('.items-card .it-row:not(.it-head)');
          const name = row?.querySelector('.it-name-col');
          return {
            nameWidth: name ? Math.round(name.getBoundingClientRect().width) : 0,
            overflow: Math.max(0, document.documentElement.scrollWidth - window.innerWidth)
          };
        });
        assert(
          layout.nameWidth > 150,
          `колонка названия в составе сжалась до ${layout.nameWidth}px`
        );
        assert(layout.overflow === 0, 'карточка заявки скроллится по горизонтали');
      }

      await page.goBack();
      await page.waitForTimeout(700);
      await expectVisible(page.locator('main .tile, main .row-link').first(), 'возврат из карточки не вернул к списку');
      assert(
        (await page.evaluate(() => location.hash)) === '#/requests',
        'после возврата не список заявок'
      );
    }
  },
  {
    name: 'Мобильный клиент: свайп вкладок профиля',
    role: 'client',
    mobile: true,
    async run(page) {
      await page.goto(`${BASE}/#/profile`, { waitUntil: 'domcontentloaded' });
      await page.waitForTimeout(1500);

      const current = () =>
        page.evaluate(
          () =>
            document
              .querySelector('[role="tab"][aria-selected="true"]')
              ?.getAttribute('aria-label') ?? ''
        );

      const before = await current();
      assert(before === 'Профиль', `профиль открыт не на первой вкладке («${before}»)`);

      await swipeOnPage(page, 320, 120);
      const afterLeft = await current();
      assert(afterLeft !== before, 'свайп влево не переключил вкладку');

      await swipeOnPage(page, 120, 320);
      const afterRight = await current();
      assert(afterRight === before, `свайп вправо не вернул вкладку «${before}» (сейчас «${afterRight}»)`);
    }
  },
  {
    name: 'Мобильный клиент: корзина',
    role: 'client',
    mobile: true,
    async run(page) {
      await page.goto(`${BASE}/#/stocks`, { waitUntil: 'domcontentloaded' });

      const add = page.locator('button[aria-label^="Добавить в корзину"]').first();
      await expectVisible(add, 'нет кнопок «Добавить в корзину» (склад или корзина выключены?)');
      await add.click();

      // на мобильном корзина — в нижнем меню «Ещё», бейдж с количеством на кнопке
      const more = page.locator('.mobile-nav .nav-more');
      await expectVisible(more, 'нет кнопки «Ещё» в нижнем меню');
      await more.click();
      await page.waitForTimeout(350);

      const cart = page.locator('.mobile-menu a', { hasText: 'Корзина' }).first();
      await expectVisible(cart, 'нет «Корзины» в меню «Ещё»');
      await cart.click();

      await page.waitForTimeout(600);
      const hash = await page.evaluate(() => location.hash);
      assert(hash === '#/cart', `корзина не открылась (${hash})`);
      assert(
        !(await page.locator('.page').first().isHidden()),
        'страница корзины пустая'
      );
    }
  },
  {
    name: 'Мобильный менеджер: меню «Ещё»',
    role: 'manager',
    mobile: true,
    async run(page) {
      await page.goto(`${BASE}/#/requests`, { waitUntil: 'domcontentloaded' });
      await page.waitForTimeout(1500);

      const nav = page.locator('.mobile-nav');
      const primary = await nav.locator('a').count();
      assert(primary === 4, `в нижнем меню ${primary} разделов вместо 4`);

      // шапка не дублирует навигацию: только уведомления и аватар
      const headerLinks = await page
        .locator('header .bell-info, header .bell-audit, header .bell-chat, header .bell-cart')
        .evaluateAll((els) => els.filter((el) => getComputedStyle(el).display !== 'none').length);
      assert(headerLinks === 0, `в мобильной шапке осталось служебных кнопок: ${headerLinks}`);

      const more = nav.locator('.nav-more');
      await expectVisible(more, 'нет кнопки «Ещё»');
      await more.click();
      await page.waitForTimeout(350);

      const menu = page.locator('.mobile-menu');
      await expectVisible(menu, 'боковое меню не открылось');
      const about = menu.locator('a', { hasText: 'О программе' }).first();
      await expectVisible(about, 'в меню «Ещё» нет пункта «О программе»');
      await about.click();
      await page.waitForTimeout(700);

      assert(
        (await page.evaluate(() => location.hash)) === '#/about',
        'переход из бокового меню не открыл «О программе»'
      );
      assert((await page.locator('.mobile-menu').count()) === 0, 'меню не закрылось после перехода');

      await page.keyboard.press('Escape');
      await page.waitForTimeout(200);
      assert(
        Math.max(
          0,
          await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
        ) === 0,
        'страница скроллится по горизонтали'
      );
    }
  },
  {
    name: 'доступность: skip-ссылка не ломает маршрут',
    role: 'manager',
    smoke: true,
    async run(page) {
      await page.goto(`${BASE}/#/requests`, { waitUntil: 'domcontentloaded' });
      await expectVisible(page.locator('nav.rail-nav'), 'не загрузилась навигация');

      const hashBefore = await page.evaluate(() => location.hash);

      await page.keyboard.press('Tab');
      const focusedClass = await page.evaluate(() => document.activeElement?.className ?? '');
      assert(focusedClass.includes('skip-link'), `первый Tab ушёл не на skip-ссылку: ${focusedClass}`);

      await page.keyboard.press('Enter');
      const state = await page.evaluate(() => ({
        hash: location.hash,
        activeId: document.activeElement?.id ?? '',
        notFound: document.body.innerText.includes('Страница не найдена')
      }));

      assert(state.hash === hashBefore, `skip-ссылка изменила маршрут: ${state.hash}`);
      assert(state.activeId === 'main-content', `фокус не перемещён в main: ${state.activeId}`);
      assert(!state.notFound, 'skip-ссылка привела на 404');
    }
  },
  {
    name: 'корзина: устаревший ответ цен не перезаписывает актуальные',
    role: 'manager',
    smoke: true,
    async run(page, ctx) {
      const token = ctx.session.token;
      const warehouses = await fetch(`${API}/stocks/warehouses`, {
        headers: { Authorization: `Bearer ${token}` }
      });

      assert(warehouses.ok, `не удалось получить склады: HTTP ${warehouses.status}`);

      const warehousesList = (await warehouses.json()).data.items;
      const warehouse = warehousesList[0];

      assert(warehouse, 'нет склада для теста корзины');
      const warehouseIdByName = new Map(warehousesList.map((item) => [item.name, item.id]));

      await fetch(`${API}/preferences/filters/stocks`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` }
      });

      const seed = [
        { warehouseId: warehouse.id, warehouseName: warehouse.name, name: 'Aster', unit: 'шт', quantity: 1 },
        { warehouseId: warehouse.id, warehouseName: warehouse.name, name: 'Teko', unit: 'шт', quantity: 1 }
      ];

      await page.addInitScript(
        ([userId, items]) => {
          localStorage.setItem(`crm.cart.${userId}`, JSON.stringify(items));
        },
        [ctx.session.user.id, seed]
      );

      // Включаем цены только для этого теста — без изменения настроек БД.
      await page.route('**/api/v2/settings/app', async (route) => {
        const response = await route.fetch();
        const json = await response.json();

        json.data.prices_enabled = true;
        json.data.prices_configured = true;

        await route.fulfill({ response, json });
      });

      let calls = 0;
      let expectedByKey = new Map();

      await page.route('**/api/v2/requests/price-preview', async (route) => {
        calls += 1;
        const body = route.request().postDataJSON();
        const keys = body.items.map((item) => `${item.warehouse_id}|${item.name}`);
        const prices = calls === 1 ? keys.map(() => 999) : keys.map((_, index) => 100 * calls + index);

        expectedByKey = new Map(keys.map((key, index) => [key, prices[index]]));

        if (calls === 1) {
          // Первый (устаревший) ответ приходит последним.
          await new Promise((resolve) => setTimeout(resolve, 1800));
        }

        await route.fulfill({
          json: {
            ok: true,
            data: {
              enabled: true,
              type: { id: 1, title: 'E2E цена' },
              types: [],
              items: prices.map((price) => ({ price, sum: null })),
              total: null,
              requires_type: false
            }
          }
        });
      });

      await page.goto(`${BASE}/#/cart`, { waitUntil: 'domcontentloaded' });
      await expectVisible(page.locator('.rows .row').first(), 'корзина не загрузилась');

      // Пока первый запрос в полёте, меняем состав корзины.
      await page.getByRole('button', { name: /^Убрать: Aster/ }).click();
      await page.getByRole('button', { name: /^Увеличить: Teko/ }).click();

      await page.goto(`${BASE}/#/stocks`, { waitUntil: 'domcontentloaded' });
      await expectVisible(page.locator('.level, .tile').first(), 'не загрузился список номенклатуры');
      await expectVisible(
        page.locator('button[aria-label^="Добавить в корзину"]').first(),
        'нет кнопки добавления в корзину'
      );
      await page.locator('button[aria-label^="Добавить в корзину"]').first().click();
      await page.goto(`${BASE}/#/cart`, { waitUntil: 'domcontentloaded' });
      await expectVisible(page.locator('.rows .row').first(), 'корзина не открылась повторно');

      // Ждём запоздавший ответ первого запроса.
      await page.waitForTimeout(2200);

      const rows = await page.locator('.rows .row').evaluateAll((elements) =>
        elements.map((row) => ({
          name: row.querySelector('.name')?.textContent?.trim() ?? '',
          warehouse: row.querySelector('.wh')?.textContent?.trim() ?? '',
          price: (row.querySelector('.price')?.textContent ?? '').replace(/^Цена:\s*/, '').trim()
        }))
      );

      assert(rows.length === expectedByKey.size, 'в корзине не актуальный состав');
      assert(!rows.some((row) => row.name === 'Aster'), 'удалённая позиция осталась в корзине');
      assert(!rows.some((row) => row.price.includes('999')), 'применился устаревший ответ цен');

      for (const row of rows) {
        const warehouseId = warehouseIdByName.get(row.warehouse) ?? warehouse.id;
        const warehouseKey = `${warehouseId}|${row.name}`;
        const expected = expectedByKey.get(warehouseKey);
        const formatted =
          expected === undefined
            ? '—'
            : `${expected.toLocaleString('ru-RU', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ₽`;

        assert(row.price === formatted, `цена «${row.name}»: ${row.price}, ожидалось ${formatted}`);
      }
    }
  },
  {
    name: 'отчёты: устаревший ответ периода не перезаписывает свежий',
    role: 'admin',
    smoke: true,
    async run(page) {
      let calls = 0;

      await page.route('**/api/v2/reports/summary*', async (route) => {
        calls += 1;
        const response = await route.fetch();
        const json = await response.json();
        const value = calls === 1 ? 999999 : 123456;

        json.data.totals.created_in_period = value;

        if (calls === 1) {
          await new Promise((resolve) => setTimeout(resolve, 1800));
        }

        await route.fulfill({ response, json });
      });

      await page.goto(`${BASE}/#/reports`, { waitUntil: 'domcontentloaded' });
      await expectVisible(page.getByText('Создано за период'), 'отчёт не загрузился');

      await page.locator('.toolbar-menu-root [aria-haspopup="menu"]').first().click();
      await page.getByRole('menuitem', { name: 'Фильтры' }).click();
      const dialog = page.getByRole('dialog');
      const from = dialog.getByLabel('Период с');
      await from.fill('2026-01-01');
      await dialog.getByRole('button', { name: 'Применить' }).click();

      await page.waitForFunction(
        () => document.body.innerText.includes('123456'),
        undefined,
        { timeout: 15000 }
      );

      // Ждём запоздавший ответ первого запроса.
      await page.waitForTimeout(2100);

      const text = await page.locator('.tiles').innerText();

      assert(!text.includes('999999'), 'устаревший ответ отчёта перезаписал актуальный');
      assert(text.includes('123456'), 'актуальные данные отчёта потеряны');
    }
  },
  {
    name: 'lazy view: ошибка загрузки показывает повтор',
    role: 'manager',
    smoke: true,
    async run(page) {
      // Vite dev отдаёт /src/views/Reports.svelte, production preview —
      // assets/Reports-<hash>.js. Перехватываем чанк по pathname в обоих режимах.
      const isReportsChunk = (url) => {
        try {
          const pathname = new URL(url).pathname;

          return pathname.endsWith('/Reports.svelte') || /\/assets\/Reports-[^/]+\.js$/.test(pathname);
        } catch {
          return false;
        }
      };

      const started = Date.now();
      const diag = {
        startedAt: new Date().toISOString(),
        browser: {},
        serviceWorker: { beforeLoad: null, beforeError: null, beforeRetry: null, rightAfterRetry: null, afterRetry: null, workers: [], cachedChunk: null },
        reload: null,
        chunkPathname: null,
        stages: [],
        network: { beforeRetry: [], afterRetry: [], blocked: 0, afterRetryBlocked: 0, firstAfterRetryAt: null },
        errors: { page: [], console: [], requestFailed: [], serviceWorker: [] },
        outcome: 'unknown',
        failure: null
      };
      let currentStage = 'init';
      let phase = 'beforeRetry';
      let failure = null;

      const mark = (stage) => {
        currentStage = stage;
        diag.stages.push({ stage, t: Date.now() - started });
      };
      const swState = async () => {
        try {
          return await page.evaluate(async () => ({
            controller: Boolean(navigator.serviceWorker?.controller),
            registrations: navigator.serviceWorker
              ? (await navigator.serviceWorker.getRegistrations()).length
              : 0,
            url: location.href
          }));
        } catch (cause) {
          return { error: String(cause?.message ?? cause) };
        }
      };
      const event = (kind, extra) => ({
        kind,
        t: Date.now() - started,
        stage: currentStage,
        ...extra
      });

      // Service worker включается только в production и перехватывает .js,
      // поэтому перехват должен быть на уровне контекста, а не страницы.
      const context = page.context();
      const browser = context.browser();

      diag.browser = {
        name: browser ? browser.browserType().name() : null,
        version: browser ? browser.version() : null,
        userAgent: await page.evaluate(() => navigator.userAgent).catch(() => null),
        pageUrl: page.url()
      };

      context.on('request', (request) => {
        if (!isReportsChunk(request.url())) {
          return;
        }

        const pathname = new URL(request.url()).pathname;

        if (diag.chunkPathname === null) {
          diag.chunkPathname = pathname;
        }

        diag.network[phase].push(
          event('request', {
            pathname,
            method: request.method(),
            resourceType: request.resourceType()
          })
        );

        if (phase === 'afterRetry' && diag.network.firstAfterRetryAt === null) {
          diag.network.firstAfterRetryAt = Date.now() - started;
          mark('first-new-chunk-request-after-retry');
        }
      });
      context.on('response', (response) => {
        if (isReportsChunk(response.url())) {
          diag.network[phase].push(
            event('response', {
              pathname: new URL(response.url()).pathname,
              status: response.status()
            })
          );

          if (phase === 'afterRetry' && diag.network.firstAfterRetryAt === null) {
            diag.network.firstAfterRetryAt = Date.now() - started;
            mark('first-new-chunk-response-after-retry');
          }
        }
      });
      context.on('requestfailed', (request) => {
        if (isReportsChunk(request.url())) {
          const info = event('requestfailed', {
            pathname: new URL(request.url()).pathname,
            error: request.failure()?.errorText ?? null
          });

          diag.network[phase].push(info);
          diag.errors.requestFailed.push(info);
        }
      });
      context.on('serviceworker', (worker) => {
        const info = event('serviceworker', { url: worker.url() });

        diag.serviceWorker.workers.push(info);
        diag.errors.serviceWorker.push({ ...info, kind: 'registered' });
      });
      page.on('pageerror', (error) => {
        diag.errors.page.push(event('pageerror', { message: String(error.message ?? error).slice(0, 500) }));
      });
      page.on('console', (message) => {
        if (message.type() === 'error') {
          diag.errors.console.push(event('console', { message: message.text().slice(0, 500) }));
        }
      });

      let blocked = 0;

      mark('before-first-load');
      diag.serviceWorker.beforeLoad = await swState();

      await context.route(isReportsChunk, async (route) => {
        if (phase === 'beforeRetry') {
          blocked += 1;
          diag.network.blocked += 1;
        } else {
          diag.network.afterRetryBlocked += 1;
        }

        await route.abort('failed');
      });
      mark('after-chunk-block-registered');

      try {
        await page.goto(`${BASE}/#/reports`, { waitUntil: 'domcontentloaded' });
        diag.browser.pageUrl = page.url();
        diag.serviceWorker.beforeError = await swState();

        await expectVisible(
          page.getByRole('alert').getByText('Не удалось загрузить раздел'),
          'после трёх неудач нет сообщения об ошибке',
          20000
        );
        mark('after-error-state');
        assert(blocked > 0, 'перехват чанка Reports не сработал — ошибка не была вызвана загрузкой чанка');
        await expectVisible(page.getByRole('button', { name: 'Повторить' }), 'нет кнопки «Повторить»');
        assert(
          (await page.getByRole('button', { name: 'Перезагрузить страницу' }).count()) === 0,
          'осталась дублирующая кнопка перезагрузки'
        );

        mark('before-retry-click');
        diag.serviceWorker.beforeRetry = await swState();

        const hashBefore = await page.evaluate(() => location.hash);

        diag.reload = { hashBefore, hashAfter: null, markerCleared: false };

        // Маркер живёт только в текущем документе: его исчезновение
        // подтверждает полноценную перезагрузку страницы.
        await page.evaluate(() => {
          window.__lazyReloadMarker = 'before-retry';
        });

        await context.unroute(isReportsChunk);
        await page.getByRole('button', { name: 'Повторить' }).click();
        phase = 'afterRetry';
        mark('after-retry-click');

        await page.waitForFunction(
          () => typeof window.__lazyReloadMarker === 'undefined',
          undefined,
          { timeout: 20000, polling: 100 }
        );
        diag.reload.markerCleared = true;
        mark('page-reloaded');

        const hashAfter = await page.evaluate(() => location.hash);

        diag.reload.hashAfter = hashAfter;
        assert(hashAfter === hashBefore, `hash-маршрут не сохранён после Retry: ${hashAfter}`);
        diag.serviceWorker.rightAfterRetry = await swState();

        await expectVisible(page.getByText('Создано за период'), 'повтор не загрузил раздел', 20000);
        assert((await page.getByRole('alert').count()) === 0, 'состояние ошибки не сбросилось');

        if (diag.chunkPathname !== null) {
          diag.serviceWorker.cachedChunk = await page.evaluate(async (path) => {
            if (!('caches' in window)) {
              return null;
            }

            const url = new URL(path, location.origin).href;

            for (const name of await caches.keys()) {
              const response = await (await caches.open(name)).match(url);

              if (response) {
                return { cache: name, status: response.status };
              }
            }

            return null;
          }, diag.chunkPathname);
          assert(
            diag.serviceWorker.cachedChunk === null || diag.serviceWorker.cachedChunk.status === 200,
            'в Cache Storage сохранён ошибочный ответ чанка'
          );
        }

        mark('section-loaded');
        diag.outcome = 'success';
      } catch (cause) {
        failure = cause;
        diag.outcome = 'failure';
        diag.failure = String(cause?.message ?? cause);
        mark('retry-timeout-or-failure');
        diag.serviceWorker.afterRetry = await swState();
      } finally {
        diag.finishedAt = new Date().toISOString();
        diag.durationMs = Date.now() - started;
        diag.network.beforeRetryCount = diag.network.beforeRetry.length;
        diag.network.afterRetryCount = diag.network.afterRetry.length;
        console.log(`\nLAZYVIEW_RETRY_DIAGNOSTICS\n${JSON.stringify(diag, null, 2)}\n`);
      }

      if (failure !== null) {
        throw failure;
      }
    }
  },
  {
    name: 'smoke: основные маршруты без 404 и runtime-ошибок',
    role: 'manager',
    smoke: true,
    async run(page) {
      const errors = [];

      page.on('pageerror', (error) => errors.push(String(error.message ?? error)));

      for (const route of [
        '/requests',
        '/requests/new',
        '/clients',
        '/stocks',
        '/reports',
        '/chat',
        '/notifications',
        '/profile',
        '/about'
      ]) {
        await page.goto(`${BASE}/#${route}`, { waitUntil: 'domcontentloaded' });
        await page.waitForTimeout(300);
        const body = await page.locator('body').innerText();

        assert(!body.includes('Страница не найдена'), `маршрут ${route} привёл на 404`);
      }

      // Карточка заявки — отдельно: нужен существующий ID.
      const sessions = await page.evaluate(() => ({
        token: localStorage.getItem('crm_token')
      }));
      const response = await fetch(`${API}/requests?per_page=1`, {
        headers: { Authorization: `Bearer ${sessions.token}` }
      });
      assert(response.ok, `не удалось получить заявку: HTTP ${response.status}`);
      const requestId = (await response.json()).data.items[0]?.id;
      assert(requestId, 'нет заявки для проверки карточки');

      await page.goto(`${BASE}/#/requests/${requestId}`, { waitUntil: 'domcontentloaded' });
      await expectVisible(page.locator('h1'), 'в карточке заявки нет заголовка');
      assert(errors.length === 0, `runtime-ошибки: ${errors.join('; ')}`);
    }
  },
  {
    name: 'admin: устаревший ответ модулей не перезаписывает свежий',
    role: 'admin',
    smoke: true,
    async run(page) {
      let calls = 0;

      await page.route('**/api/v2/admin/modules', async (route) => {
        calls += 1;
        const response = await route.fetch();
        const json = await response.json();
        const modules = json.data?.modules ?? [];

        if (modules.length > 0) {
          modules[0].title = calls === 1 ? 'STALE-МОДУЛЬ' : 'FRESH-МОДУЛЬ';
        }

        if (calls === 1) {
          await new Promise((resolve) => setTimeout(resolve, 1800));
        }

        await route.fulfill({ response, json });
      });

      await page.goto(`${BASE}/#/settings/modules/requests`, { waitUntil: 'domcontentloaded' });

      const nav = page.locator('.settings-nav');

      const modulesButton = nav.getByRole('button', { name: 'Модули', exact: true });
      await expectVisible(modulesButton, 'меню настроек не загрузилось');

      if ((await modulesButton.getAttribute('aria-expanded')) === 'false') {
        await modulesButton.click();
      }
      await expectVisible(
        nav.locator('.settings-nav-child').first(),
        'меню модулей не загрузилось',
        20000
      );
      await nav.locator('.settings-nav-child').first().click();

      await page.waitForFunction(() => document.body.innerText.includes('FRESH-МОДУЛЬ'), undefined, {
        timeout: 15000
      });

      // Ждём запоздавший ответ первой загрузки.
      await page.waitForTimeout(2100);

      const text = await page.locator('.module-card').first().innerText();

      assert(!text.includes('STALE-МОДУЛЬ'), 'устаревшие модули перезаписали свежие');
      assert(text.includes('FRESH-МОДУЛЬ'), 'актуальные модули потеряны');
    }
  },
  {
    name: 'permissions: techadmin — SMTP, почтовые операции и аудит',
    role: 'admin',
    smoke: true,
    async run(page, ctx) {
      const token = ctx.session.token;

      for (const path of [
        '/admin/settings/email',
        '/admin/templates',
        '/admin/queue',
        '/admin/report-schedules',
        '/admin/audit',
        '/admin/audit/actions'
      ]) {
        const status = await apiGetStatus(path, token);

        assert(status === 200, `${path}: ожидался 200 для тех. администратора, а не ${status}`);
      }
    }
  },
  {
    name: 'permissions: admin — mail.send без mail.manage и доступ к аудиту',
    role: 'administrator',
    smoke: true,
    async run(page, ctx) {
      const token = ctx.session.token;
      const me = await fetch(`${API}/auth/me`, {
        headers: { Authorization: `Bearer ${token}` }
      });

      assert(me.ok, `не удалось получить /auth/me: HTTP ${me.status}`);

      const capabilities = (await me.json()).data.capabilities;

      assert(capabilities.includes('mail.send'), 'у уровня 50 должен быть mail.send');
      assert(!capabilities.includes('mail.manage'), 'у уровня 50 не должно быть mail.manage');
      assert(!capabilities.includes('roles.manage'), 'у уровня 50 не должно быть roles.manage');
      assert(capabilities.includes('mail.recovery'), 'mail.recovery не должен зависеть от mail.send');
      assert(capabilities.includes('audit.view'), 'у уровня 50 должен быть audit.view');

      const smtp = await apiGetStatus('/admin/settings/email', token);

      assert(smtp === 403, `SMTP без mail.manage должен быть закрыт, а не ${smtp}`);

      for (const path of ['/admin/templates', '/admin/queue', '/admin/report-schedules']) {
        const status = await apiGetStatus(path, token);

        assert(status === 200, `${path}: ожидался 200 по mail.send, а не ${status}`);
      }

      for (const path of ['/admin/audit', '/admin/audit/actions']) {
        const status = await apiGetStatus(path, token);

        assert(status === 200, `${path}: ожидался 200 по audit.view, а не ${status}`);
      }
    }
  },
  {
    name: 'permissions: manager — отказ в почтовых и аудит-эндпоинтах',
    role: 'manager',
    smoke: true,
    async run(page, ctx) {
      const token = ctx.session.token;
      const me = await fetch(`${API}/auth/me`, {
        headers: { Authorization: `Bearer ${token}` }
      });

      assert(me.ok, `не удалось получить /auth/me: HTTP ${me.status}`);

      const capabilities = (await me.json()).data.capabilities;

      assert(capabilities.includes('mail.recovery'), 'уровень 10 должен сохранить mail.recovery');
      assert(!capabilities.includes('mail.send'), 'уровень 10 не должен получать mail.send');
      assert(!capabilities.includes('mail.manage'), 'уровень 10 не должен получать mail.manage');
      assert(!capabilities.includes('audit.view'), 'уровень 10 не должен получать audit.view');

      for (const path of [
        '/admin/settings/email',
        '/admin/templates',
        '/admin/queue',
        '/admin/report-schedules',
        '/admin/audit',
        '/admin/audit/actions'
      ]) {
        const status = await apiGetStatus(path, token);

        assert(status === 403, `${path}: ожидался 403 без прав, а не ${status}`);
      }
    }
  },
  {
    name: 'permissions UI: Mail при уровне 90 доступны все разделы',
    role: 'admin',
    smoke: true,
    async run(page) {
      await page.goto(`${BASE}/#/settings/mail`, { waitUntil: 'domcontentloaded' });
      await expectVisible(
        page.locator('.settings-nav-item', { hasText: 'Почта' }),
        'уровень 90 не видит вкладку «Почта»'
      );

      const tabs = await page.locator('.settings-nav-child').allTextContents();

      for (const title of ['SMTP', 'Шаблоны писем', 'Расписание отчётов', 'Очередь отправки']) {
        assert(tabs.some((item) => item.includes(title)), `уровень 90 не видит раздел «${title}»`);
      }

      await page.goto(`${BASE}/#/settings/mail/smtp`, { waitUntil: 'domcontentloaded' });
      await expectVisible(page.getByRole('heading', { name: 'SMTP' }), 'SMTP-форма не открылась');
    }
  },
  {
    name: 'permissions UI: Mail при уровне 50 без SMTP',
    role: 'administrator',
    smoke: true,
    async run(page) {
      await page.goto(`${BASE}/#/settings/mail/templates`, { waitUntil: 'domcontentloaded' });
      await expectVisible(
        page.locator('.settings-nav-item', { hasText: 'Почта' }),
        'уровень 50 не видит вкладку «Почта»'
      );
      assert(
        (await page.getByText('Нет доступных настроек').count()) === 0,
        'уровень 50 видит пустой экран настроек'
      );

      const tabs = await page.locator('.settings-nav-child').allTextContents();

      assert(!tabs.some((item) => item.includes('SMTP')), 'уровень 50 видит SMTP без mail.manage');

      for (const title of ['Шаблоны писем', 'Расписание отчётов', 'Очередь отправки']) {
        assert(tabs.some((item) => item.includes(title)), `уровень 50 не видит раздел «${title}»`);
      }

      await expectVisible(
        page.getByRole('heading', { name: 'Шаблоны писем' }),
        'уровень 50 не открыл шаблоны писем'
      );
    }
  },
  {
    name: 'permissions UI: уровень 10 не видит административные разделы',
    role: 'manager',
    smoke: true,
    async run(page) {
      for (const route of ['/settings', '/admin/audit']) {
        await page.goto(`${BASE}/#${route}`, { waitUntil: 'domcontentloaded' });
        await expectVisible(
          page.getByRole('heading', { name: 'Страница не найдена' }),
          `уровень 10 получил доступ к ${route}`
        );
      }

      assert(
        (await page.getByRole('link', { name: 'Журнал аудита' }).count()) === 0,
        'менеджер видит ссылку на аудит'
      );
      assert(
        (await page.locator('.settings-nav-item', { hasText: 'Почта' }).count()) === 0,
        'менеджер видит вкладку «Почта»'
      );
    }
  },
  {
    name: 'audit UI: уровень 90 с audit.view открывает журнал',
    role: 'admin',
    smoke: true,
    async run(page) {
      await page.goto(`${BASE}/#/requests`, { waitUntil: 'domcontentloaded' });
      await page.getByRole('button', { name: 'Группа «Система»' }).click();
      await expectVisible(
        page.getByRole('link', { name: 'Журнал аудита' }),
        'у тех. администратора нет ссылки на журнал'
      );
      await page.getByRole('link', { name: 'Журнал аудита' }).click();
      await expectVisible(page.getByRole('heading', { name: 'Журнал' }), 'журнал не открылся');
    }
  },
  {
    name: 'audit UI: уровень 50 с audit.view открывает журнал',
    role: 'administrator',
    smoke: true,
    async run(page) {
      await page.goto(`${BASE}/#/requests`, { waitUntil: 'domcontentloaded' });
      await page.getByRole('button', { name: 'Группа «Система»' }).click();
      await expectVisible(
        page.getByRole('link', { name: 'Журнал аудита' }),
        'у администратора нет ссылки на журнал'
      );
      await page.getByRole('link', { name: 'Журнал аудита' }).click();
      await expectVisible(page.getByRole('heading', { name: 'Журнал' }), 'журнал не открылся у уровня 50');
    }
  },
  {
    name: 'admin: модули и документы после удаления legacy-панелей',
    role: 'admin',
    smoke: true,
    async run(page) {
      await page.goto(`${BASE}/#/settings/modules/requests`, { waitUntil: 'domcontentloaded' });
      await expectVisible(
        page.getByRole('heading', { name: 'Группы доступа' }),
        'управление модулями не загрузилось'
      );
      assert(
        (await page.getByRole('button', { name: 'Роли', exact: true }).count()) === 0,
        'устаревшая вкладка «Роли» осталась'
      );
      assert(
        (await page.getByRole('button', { name: 'Пользователи', exact: true }).count()) === 0,
        'устаревшая вкладка «Пользователи» осталась'
      );

      await page.goto(`${BASE}/#/settings/docs`, { waitUntil: 'domcontentloaded' });
      await expectVisible(page.locator('.docs .doc-tabs button').first(), 'документы не загрузились');
      await expectVisible(page.getByLabel('Заголовок'), 'редактор документа не открылся');
    }
  },
  {
    name: 'permissions: сотрудник видит всех клиентов и заявки, экспорт не ограничен',
    role: 'manager',
    smoke: true,
    async run(page, ctx) {
      const token = ctx.session.token;
      const api = async (path) => {
        const response = await fetch(`${API}${path}`, {
          headers: { Authorization: `Bearer ${token}` }
        });
        const text = await response.text();
        let json = null;
        try {
          json = JSON.parse(text);
        } catch {
          // экспорт возвращает не JSON
        }
        return { status: response.status, json, text, headers: response.headers };
      };

      const clients = await api('/clients?manager=none&state=active&per_page=100');

      assert(clients.status === 200, `список клиентов без менеджера: HTTP ${clients.status}`);
      const clientItems = clients.json?.data?.items;

      assert(Array.isArray(clientItems), 'список клиентов без менеджера не содержит data.items');
      const clientId = clientItems[0]?.id;

      assert(clientId > 0, 'нет клиента без менеджера для проверки доступа');
      const clientCard = await api(`/clients/${clientId}`);

      assert(clientCard.status === 200, `карточка чужого клиента: HTTP ${clientCard.status}`);

      const requests = await api('/requests?per_page=100');

      assert(requests.status === 200, `список заявок: HTTP ${requests.status}`);
      const items = requests.json?.data?.items ?? [];
      const unassigned = items.find((item) => item.manager === null);

      assert(
        unassigned && unassigned.id > 0,
        'нет незакреплённой заявки для проверки доступа'
      );
      const detail = await api(`/requests/${unassigned.id}`);

      assert(detail.status === 200, `карточка незакреплённой заявки: HTTP ${detail.status}`);
      const exported = await api('/requests?export=csv&per_page=100');
      const contentType = exported.headers.get('content-type') ?? '';

      assert(exported.status === 200, `экспорт заявок: HTTP ${exported.status}`);
      assert(contentType.includes('text/csv'), `экспорт должен быть CSV, а не ${contentType}`);
      assert(exported.text.includes('Номер'), 'в CSV нет заголовка «Номер»');
      assert(
        typeof unassigned.number === 'string' && unassigned.number.length > 0,
        'у выбранной заявки нет номера для проверки экспорта'
      );
      assert(
        exported.text.includes(unassigned.number),
        'экспорт не содержит незакреплённую заявку, выбранную для проверки'
      );
    }
  },
  {
    name: 'permissions: просмотр всех клиентов не даёт права на изменение',
    role: 'manager',
    smoke: true,
    async run(page, ctx) {
      const token = ctx.session.token;
      const api = async (method, path, body) => {
        const response = await fetch(`${API}${path}`, {
          method,
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
          body: body ? JSON.stringify(body) : undefined
        });
        const text = await response.text();
        let json = null;
        try {
          json = JSON.parse(text);
        } catch {
          // пустое тело при 403
        }
        return { status: response.status, json };
      };

      const clients = await api('GET', '/clients?manager=none&state=active&per_page=100');

      assert(clients.status === 200, `клиенты без менеджера: HTTP ${clients.status}`);
      const list = clients.json?.data?.items;

      assert(Array.isArray(list), 'клиенты без менеджера не содержат data.items');
      const target = list[0];

      assert(
        target && target.id > 0 && target.reg_state === 'active',
        'нет активного клиента без менеджера для проверки прав на изменение'
      );
      const originalName = String(target.name ?? '');

      assert(originalName.length > 0, 'у выбранного клиента нет имени для readback-проверки');
      const updated = await api('PATCH', `/clients/${target.id}`, { name: 'E2E-denied' });

      assert(
        updated.status === 403,
        `изменение чужого клиента должно быть запрещено, а не ${updated.status}`
      );

      const readback = await api('GET', `/clients/${target.id}`);

      assert(readback.status === 200, `повторное чтение клиента: HTTP ${readback.status}`);
      const currentName = String(readback.json?.data?.client?.name ?? '');

      assert(
        currentName === originalName && currentName !== 'E2E-denied',
        `имя клиента изменилось после отклонённого PATCH: ${currentName}`
      );
    }
  },
  {
    name: 'permissions: клиент не видит чужих клиентов и заявки',
    role: 'client',
    smoke: true,
    async run(page, ctx) {
      const token = ctx.session.token;
      const api = async (path) => {
        const response = await fetch(`${API}${path}`, {
          headers: { Authorization: `Bearer ${token}` }
        });
        const text = await response.text();
        let json = null;
        try {
          json = JSON.parse(text);
        } catch {
          // не JSON — не важно
        }
        return { status: response.status, json, text };
      };

      const clients = await api('/clients?per_page=20');

      assert(clients.status === 403, `клиент получил список клиентов: HTTP ${clients.status}`);
      const requests = await api('/requests?per_page=100');

      assert(requests.status === 200, `свои заявки клиента: HTTP ${requests.status}`);
      const items = requests.json?.data?.items ?? [];
      const ownId = Number(ctx.session.user.id);

      assert(items.length > 0, 'у клиента нет заявки для проверки');
      assert(
        items.every((item) => Number(item.client?.id) === ownId),
        'клиенту показана заявка другого клиента'
      );
    }
  },
  {
    name: 'demo guard: инфраструктурные мутации запрещены при DEMO_MODE=true',
    role: 'admin',
    smoke: true,
    demo: true,
    async run(page, ctx) {
      const publicData = (await (await fetch(`${API}/settings/public`)).json()).data;

      assert(publicData.demo_mode === true, 'сценарий требует DEMO_MODE=true');

      const token = ctx.session.token;
      const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
      const rolesBefore = await fetch(`${API}/roles`, { headers });
      const before = JSON.stringify((await rolesBefore.json()).data?.items ?? []);
      const dbPath = path.resolve('../api/config/database.json');
      let dbMtime = null;

      try {
        dbMtime = (await stat(dbPath)).mtimeMs;
      } catch {
        // В CI API работает в отдельном контейнере — файл недоступен.
      }

      const updateDir = process.env.CRM7_UPDATE_DIR;
      const updateFiles = ['status.json', 'request.json', 'apply.lock'];
      const updateState = async () => {
        if (!updateDir) {
          return null;
        }

        const state = [];

        for (const file of updateFiles) {
          const filePath = path.join(updateDir, file);

          try {
            const [content, info] = await Promise.all([
              readFile(filePath, 'utf8'),
              stat(filePath)
            ]);

            state.push([file, content, info.size, info.mtimeMs]);
          } catch {
            // Файл отсутствует или недоступен — фиксируем это как часть состояния.
            state.push([file, null, null, null]);
          }
        }

        return JSON.stringify(state);
      };
      const updateBefore = await updateState();

      const forbidden = [
        ['POST', '/admin/settings/database'],
        ['POST', '/admin/settings/database/test'],
        ['GET', '/admin/settings/database'],
        ['POST', '/admin/update/apply'],
        ['POST', '/admin/modules']
      ];

      for (const [method, route] of forbidden) {
        const response = await fetch(`${API}${route}`, {
          method,
          headers,
          body: method === 'GET' ? undefined : '{}'
        });
        const text = await response.text();

        assert(response.status === 403, `${method} ${route}: ожидался 403, а не ${response.status}`);
        assert(
          text === '{"error":{"code":"demo_mode"}}',
          `${method} ${route}: неверный формат ответа ${text}`
        );
      }

      const rolesAfter = await fetch(`${API}/roles`, { headers });
      const after = JSON.stringify((await rolesAfter.json()).data?.items ?? []);

      assert(after === before, 'матрица прав изменилась после отклонённых запросов');

      if (dbMtime !== null) {
        assert((await stat(dbPath)).mtimeMs === dbMtime, 'файл конфигурации БД изменился');
      }

      assert((await updateState()) === updateBefore, 'файлы обновлений изменились после отклонённого запроса');
    }
  },
  {
    name: 'demo guard: не блокирует при DEMO_MODE=false',
    role: 'admin',
    smoke: true,
    demo: false,
    async run(page, ctx) {
      const publicData = (await (await fetch(`${API}/settings/public`)).json()).data;

      assert(publicData.demo_mode === false, 'сценарий требует DEMO_MODE=false');

      const headers = { Authorization: `Bearer ${ctx.session.token}` };
      const settings = await fetch(`${API}/admin/settings/database`, { headers });
      const settingsJson = await settings.json();

      assert(settings.status === 200, `настройки БД: HTTP ${settings.status}`);
      assert(settingsJson.data?.host, 'guard блокирует чтение настроек БД при DEMO_MODE=false');

      // Пустое тело безопасно: валидация отклонит запрос до какой-либо мутации.
      const invalid = await fetch(`${API}/admin/settings/database`, {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: '{}'
      });
      const invalidJson = await invalid.json();

      assert(invalid.status === 422, `пустой запрос: ожидался 422, а не ${invalid.status}`);
      assert(
        invalidJson.error?.code === 'validation_error',
        'валидация настроек БД не сработала'
      );

      const unauthorized = await fetch(`${API}/admin/settings/database`);

      assert(
        unauthorized.status === 401,
        `без токена ожидался 401, а не ${unauthorized.status}`
      );
    }
  },
  {
    name: 'demo guard: чтение бизнес-маршрутов доступно в демо',
    role: 'manager',
    smoke: true,
    demo: true,
    async run(page, ctx) {
      const headers = { Authorization: `Bearer ${ctx.session.token}` };

      for (const route of ['/requests', '/clients', '/chat/threads']) {
        const response = await fetch(`${API}${route}`, { headers });

        assert(response.status === 200, `${route}: ожидался 200, а не ${response.status}`);
      }
    }
  },
  {
    name: 'demo guard: создание тестового черновика доступно в демо',
    role: 'client',
    smoke: true,
    demo: true,
    async run(page, ctx) {
      const headers = {
        Authorization: `Bearer ${ctx.session.token}`,
        'Content-Type': 'application/json'
      };
      const marker = `E2E demo guard ${Date.now()}`;
      let draftId = null;

      try {
        const created = await fetch(`${API}/request-drafts`, {
          method: 'POST',
          headers,
          body: JSON.stringify({ subject: marker, body: 'Проверка демо-режима' })
        });

        assert(created.ok, `создание черновика: HTTP ${created.status}`);
        const draft = (await created.json()).data;
        draftId = Number(draft?.id);

        assert(draftId > 0, 'созданный черновик не содержит id');

        const readback = await fetch(`${API}/request-drafts/${draftId}`, { headers });

        assert(readback.status === 200, `чтение черновика: HTTP ${readback.status}`);
        assert(
          (await readback.json()).data?.subject === marker,
          'прочитанный черновик не совпадает с созданным'
        );
      } finally {
        if (draftId !== null) {
          const removed = await fetch(`${API}/request-drafts/${draftId}`, {
            method: 'DELETE',
            headers
          });

          assert(removed.status === 200, `удаление черновика: HTTP ${removed.status}`);

          const missing = await fetch(`${API}/request-drafts/${draftId}`, { headers });

          assert(missing.status === 404, `черновик не удалён: HTTP ${missing.status}`);
        }
      }
    }
  }
];

async function swipeOnPage(page, fromX, toX, y = 420) {
  await page.evaluate(
    ([x1, x2, py]) => {
      const target = document.querySelector('section.page') ?? document.body;
      const touch = (x) => new Touch({ identifier: 1, target, clientX: x, clientY: py });
      target.dispatchEvent(
        new TouchEvent('touchstart', {
          touches: [touch(x1)],
          changedTouches: [touch(x1)],
          bubbles: true,
          cancelable: true
        })
      );
      target.dispatchEvent(
        new TouchEvent('touchend', {
          touches: [],
          changedTouches: [touch(x2)],
          bubbles: true,
          cancelable: true
        })
      );
    },
    [fromX, toX, y]
  );
  await page.waitForTimeout(500);
}

async function main() {
  const passwords = await loadPasswords();
  let demoMode = false;

  try {
    const response = await fetch(`${API}/settings/public`);

    if (response.ok) {
      demoMode = (await response.json()).data?.demo_mode === true;
    }
  } catch {
    // Если публичные настройки недоступны, демо-сценарии не выбираются.
  }

  const selected = scenarios.filter(
    (scenario) =>
      Boolean(scenario.mobile) === MOBILE
      && (!SMOKE || Boolean(scenario.smoke))
      && (!scenario.persistent || PERSISTENT)
      && (scenario.demo === undefined || scenario.demo === demoMode)
      && (ONLY.length === 0 || ONLY.some((needle) => scenario.name.includes(needle)))
  );

  const persistentExcluded = scenarios.filter(
    (scenario) => scenario.persistent && !PERSISTENT
  ).length;

  await mkdir(OUT, { recursive: true });

  log(`Фронтенд: ${BASE}; API: ${API}; браузер: ${CHANNEL}; DEMO_MODE=${demoMode}`);

  if (persistentExcluded > 0) {
    log(
      `Исключено сценариев с постоянными данными: ${persistentExcluded} ` +
        '(CRM_E2E_PERSISTENT=1 только для изолированной тестовой БД)'
    );
  }
  log(`Сценариев: ${selected.length}`);

  const browser = await chromium.launch(launchOptions);
  const results = [];

  for (const scenario of selected) {
    const password = passwordFor(scenario.role, passwords);
    const started = Date.now();

    if (!password) {
      log(`✗ ${scenario.name} — не задан пароль для роли ${scenario.role}`);
      results.push({ name: scenario.name, ok: false, reason: 'нет пароля' });
      continue;
    }

    const context = await browser.newContext({
      viewport: MOBILE ? { width: 390, height: 844 } : { width: 1440, height: 900 },
      ...(MOBILE ? { isMobile: true, hasTouch: true, deviceScaleFactor: 2 } : {}),
      locale: 'ru-RU',
      timezoneId: 'Europe/Moscow'
    });
    const page = await context.newPage();
    page.setDefaultTimeout(15000);
    page.on('dialog', (dialog) => dialog.accept());

    try {
      let session = null;

      if (!scenario.bare) {
        session = await apiLogin(scenario.role, password);
        await context.addInitScript(
          ([token, user]) => {
            localStorage.setItem('crm_token', token);
            localStorage.setItem('crm_user', user);
            localStorage.setItem('crm.cookie.accepted', '1');
          },
          [session.token, JSON.stringify(session.user)]
        );
      }

      await scenario.run(page, { login: scenario.role, password, session });

      log(`✓ ${scenario.name} (${Date.now() - started} мс)`);
      results.push({ name: scenario.name, ok: true });
    } catch (cause) {
      const file = path.join(OUT, `${slug(scenario.name)}.png`);

      try {
        await page.screenshot({ path: file, fullPage: false });
      } catch {
        // скриншот не критичен
      }

      log(`✗ ${scenario.name} — ${cause.message} (${path.basename(file)})`);
      results.push({ name: scenario.name, ok: false, reason: cause.message });
    } finally {
      await context.close();
    }
  }

  await browser.close();

  const failed = results.filter((result) => !result.ok);

  log('');
  log(`Итог: ${results.length - failed.length}/${results.length} сценариев пройдено`);

  if (failed.length > 0) {
    for (const result of failed) {
      log(`  ✗ ${result.name}: ${result.reason}`);
    }

    process.exitCode = 1;
  }
}

main().catch((cause) => {
  log(`Ошибка запуска: ${cause.message}`);
  process.exitCode = 1;
});
