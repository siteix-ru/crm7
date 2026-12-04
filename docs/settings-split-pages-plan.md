> Исторический документ: описывает этап 1.x. Актуальная информация по релизу 2.0.0 — в [RELEASE-2.0.md](RELEASE-2.0.md).

# План: разделение `/settings` на отдельные страницы

## Исполнение (завершено 2026-12-03)

План выполнен: `Settings.svelte` удалён, созданы шесть страниц в
`frontend/src/views/settings/`, реестр `frontend/src/lib/settings/sections.ts`,
каркас `frontend/src/lib/components/settings/SettingsShell.svelte` и
`LegalDocumentsEditor.svelte`. Пункты группы «Система» в `NavigationRegistry.php`:
`settings-modules`, `settings-mail`, `settings-messengers`, `settings-docs`,
`settings-database`, `settings-updates`. `#/settings` редиректит на первый
доступный раздел, `#/settings/general` — на `#/organization`.

Ключевые коммиты: `cbbaf9e` (разделение), `5d22a78` (восстановление перезаписанных
файлов и фикс редиректа), `f7448fb` (уборка мёртвого CSS), `1d7f2ab` (обновление
`docs/server.md`). Выкатка на test — `sha-f7448fb`, миграций нет, health OK.

> Нижеприведённое «Текущее состояние» описывает ситуацию **до** выполнения плана
> и оставлено как исторический контекст.

## Текущее состояние (до выполнения)

`frontend/src/views/Settings.svelte` — 1655 строк, один компонент на все разделы.

- Роутинг: `/settings/:section/:sub`, где `section` ∈ `modules | mail | messengers | docs | database | updates`.
- Шапка страницы: один `PageToolbar`; контент переключается `{#if tab === ...}`.
- Сайдбар `.settings-sidebar` — плоский список 6 пунктов (после предыдущей правки подменю убраны).
- Загрузка данных: один `load()` тянет **всё сразу** — системные настройки, БД, SMTP, шаблоны,
  очередь, расписания, каналы мессенджеров, менеджеров. То есть открытие «Обновлений» грузит
  и почту, и мессенджеры.
- `Admin.svelte` (458 строк) — обёртка над `ModuleSettings` для `section="modules"` и редактор
  юридических документов для `section="docs"`.

Проблемы:

1. **Один компонент на 6 разделов** — 1655 строк, любая правка затрагивает общий файл.
2. **Лишние запросы.** `load()` выполняется один раз при входе в настройки и грузит данные всех
   разделов, даже если пользователь открыл только «Модули».
3. **Вкладки живут дважды.** Навигация по разделам есть и в сайдбаре, и в `tab`/`visibleSettingsTabs`
   внутри компонента. `activeTitle`, `pageBadgeId`, `sectionTitle`, `sectionDescription` —
   всё выводится из `tab`, который дублирует `settingsRoute.section`.
4. **Редиректы-костыли.** Два `$effect`: один переводит `general` → `/organization`, второй
   чинит невалидные `section`/`sub`. Это следствие того, что вкладки — не самостоятельные страницы.
5. **Мессенджеры и документы спрятаны.** «Документы» — это `Admin section="docs"`, то есть
   редактор юридических текстов внутри страницы настроек; «Мессенджеры» — два блока карточек.
   Ни то, ни другое не имеет своей шапки.

## Цель

Сделать каждый раздел самостоятельной страницей со своей шапкой `PageToolbar`, своим компонентом
и своей загрузкой данных:

```
/settings/modules/:code   →  SettingsModules.svelte    (PageToolbar + меню модулей + ModuleSettings)
/settings/mail/:tab       →  SettingsMail.svelte       (PageToolbar + меню разделов почты)
/settings/messengers      →  SettingsMessengers.svelte (PageToolbar + карточки каналов)
/settings/docs            →  SettingsDocs.svelte       (PageToolbar + редактор документов)
/settings/database        →  SettingsDatabase.svelte   (PageToolbar + форма подключения)
/settings/updates         →  SettingsUpdates.svelte    (PageToolbar + проверка обновлений)
```

**Каждый раздел — самостоятельный пункт в боковом меню приложения, в группе «Система».**
Плоский список внутри страницы `/settings` (`.settings-sidebar`) убирается совсем: роль навигатора
берёт на себя основное боковое меню приложения, где пункты уже сгруппированы по смыслу.

Группа «Система» сейчас (`api/src/Navigation/NavigationRegistry.php`, `group => 'system'`,
подпись из `NAV_GROUP_TITLES` в `frontend/src/lib/components/layout/nav-search.ts`):

| id | label | route | order | права |
|---|---|---|---|---|
| `settings` | Настройки | `#/settings` | 1 | `settings.manage` \|\| `mail.manage` \|\| `mail.send` \|\| `messengers.manage` |
| `admin-audit` | Журнал аудита | `#/admin/audit` | 2 | `audit.view` |
| `about` | О программе | `#/about` | 3 | — |
| `notifications` | Уведомления | `#/notifications` | 4 | модуль `notifications` |

После разделения пункт `settings` заменяется шестью пунктами, идущими перед «Журналом аудита»:

| id | label | iconId | route | order | права |
|---|---|---|---|---|---|
| `settings-modules` | Модули | `types` | `#/settings/modules` | 1 | `roles.manage` |
| `settings-mail` | Почта | `mail` | `#/settings/mail` | 2 | `mail.manage` \|\| `mail.send` |
| `settings-messengers` | Мессенджеры | `send` | `#/settings/messengers` | 3 | `messengers.manage` |
| `settings-docs` | Документы | `requests` | `#/settings/docs` | 4 | `settings.manage` |
| `settings-database` | База данных | `database` | `#/settings/database` | 5 | `roles.manage` |
| `settings-updates` | Обновления | `refresh` | `#/settings/updates` | 6 | `roles.manage` |
| `admin-audit` | Журнал аудита | `audit` | `#/admin/audit` | 7 | `audit.view` |
| `about` | О программе | `info` | `#/about` | 8 | — |
| `notifications` | Уведомления | `bell` | `#/notifications` | 9 | модуль `notifications` |

> Порядок «Журнал аудита → О программе → Уведомления» сохраняется, меняются только `order`
> (сдвиг на +5) и `order` новых пунктов. Итоговый порядок группы:
> Модули · Почта · Мессенджеры · Документы · База данных · Обновления · Журнал аудита ·
> О программе · Уведомления.

## Ограничения и допущения

- Бэкенд-API не меняется: `GET/POST /api/v2/admin/*` остаются как есть. Разделение — фронтенд.
- **Меняется реестр навигации** `api/src/Navigation/NavigationRegistry.php`: один пункт `settings`
  превращается в шесть. Это единственная серверная правка, и она декларативная —
  добавляются записи с `group => 'system'`, `route`, `iconId`, `policyCapabilities`, `order`.
  Никаких новых эндпоинтов, миграций и прав не появляется.
- Права доступа не меняются: `roles.manage` → модули/БД/обновления, `mail.manage`/`mail.send` →
  почта, `messengers.manage` → мессенджеры, `settings.manage` → документы.
  Фильтрация пунктов меню по правам уже работает через `policyCapabilities`.
- URL сохраняются обратно совместимыми: `/settings/modules/requests`, `/settings/mail/smtp` и т. д.
  работают как раньше. `#/settings` редиректит на первый доступный раздел.
- **Старый пункт `#/settings` остаётся живым**: он редиректит на первый доступный раздел.
  Поэтому ссылки из закладок и старых писем не ломаются.
- `#/admin` (stand-alone `Admin.svelte` с вкладками) сохраняется для обратной совместимости,
  но после разделения `Admin.svelte` перестаёт быть «страницей настроек» и остаётся только
  тонкой обёрткой `ModuleSettings` для legacy-маршрута.
- Демо-режим (`appSettings.demoMode`) — без изменений.
- Иконки `types`, `mail`, `send`, `requests`, `database`, `refresh` уже есть в
  `frontend/src/lib/components/ui/Icon.svelte` — новых иконок не требуется.

---

## Этап 1 — общий каркас: `SettingsShell` + реестр разделов

**Новые файлы:**

- `frontend/src/lib/settings/sections.ts` — единый реестр разделов:
  ```ts
  export type SettingsSection =
    | 'modules' | 'mail' | 'messengers' | 'docs' | 'database' | 'updates';

  export interface SettingsSectionDef {
    code: SettingsSection;
    title: string;
    icon: string;
    /** Пункт в боковом меню приложения (группа «Система»). */
    navId: string;
    route: (sub?: string) => string;
    /** Кто видит раздел. */
    can: () => boolean;
    /** Первый подраздел, если раздел требует sub. */
    firstSub?: () => string | null;
  }

  export const settingsSections: SettingsSectionDef[] = [...];
  export function visibleSections(): SettingsSectionDef[];
  export function firstVisibleRoute(): string;
  ```
  Функция `can()` читает `auth` и `appSettings` — так права описаны в одном месте вместо
  `visibleSettingsTabs` внутри `Settings.svelte`. `navId` связывает раздел с пунктом
  в `NavigationRegistry` и нужен для подсветки активного пункта в боковом меню.

- `frontend/src/lib/components/settings/SettingsShell.svelte` — **тонкая** обёртка страницы:
  - пропсы: `title`, `description?`, `leading?`, `meta?`, `actions?`, `primary?`, `children`;
  - рендерит `.settings-page` → `PageToolbar` + контент;
  - **не содержит сайдбара** — навигация теперь в основном меню приложения;
  - держит общие стили страниц настроек (ширина, отступы, `.card`).

**Что делаем:**

1. Создать `sections.ts` с шестью разделами: `code`, `title`, `icon`, `navId`, `route`, `can`,
   `firstSub`.
2. Создать `SettingsShell` — единая шапка и обёртка контента, без внутреннего сайдбара.
3. **Удалить `.settings-sidebar` целиком**: разметку, стили `.settings-sidebar`,
   `.settings-nav`, `.settings-nav-item`, `.settings-nav-label`, `.settings-layout`,
   медиазапросы `max-height: 168px` / `220px`. Это поведение уходит в основное меню приложения.
4. `SettingsIndex.svelte` — редирект-заглушка (см. этап 2), использует `firstVisibleRoute()`.

**Приёмка:**

- На страницах настроек нет левой колонки с разделами — контент занимает обычную ширину страницы
  (`page-full`), как на других разделах.
- Разделы, недоступные по правам, отсутствуют и в основном меню (через `policyCapabilities`).
- Тест `settings-sections.test.ts`: для каждой роли набор видимых разделов совпадает с текущим
  поведением (модули/БД/обновления — только `roles.manage`, и т. д.).
- Тест `design-system.test.ts` больше не проверяет `max-height: 168px` у `.settings-sidebar`
  (правило удалено вместе с сайдбаром).

---

## Этап 2 — навигация: шесть пунктов в группе «Система»

**Файлы:**

- `api/src/Navigation/NavigationRegistry.php`
- `frontend/src/App.svelte`
- `frontend/src/views/settings/SettingsIndex.svelte` (новый, редирект-заглушка)

**Что делаем:**

1. **Серверная навигация.** В `NavigationRegistry` заменить одну запись `settings` на шесть:
   ```php
   ['id' => 'settings-modules',    'label' => 'Модули',       'iconId' => 'types',
    'group' => 'system', 'route' => '#/settings/modules',    'order' => 1,
    'policyCapabilities' => ['roles.manage'], ...],
   ['id' => 'settings-mail',       'label' => 'Почта',        'iconId' => 'mail',
    'group' => 'system', 'route' => '#/settings/mail',       'order' => 2,
    'policyCapabilities' => ['mail.manage', 'mail.send'], ...],
   ['id' => 'settings-messengers', 'label' => 'Мессенджеры',  'iconId' => 'send',
    'group' => 'system', 'route' => '#/settings/messengers', 'order' => 3,
    'policyCapabilities' => ['messengers.manage'], ...],
   ['id' => 'settings-docs',       'label' => 'Документы',    'iconId' => 'requests',
    'group' => 'system', 'route' => '#/settings/docs',       'order' => 4,
    'policyCapabilities' => ['settings.manage'], ...],
   ['id' => 'settings-database',   'label' => 'База данных',  'iconId' => 'database',
    'group' => 'system', 'route' => '#/settings/database',   'order' => 5,
    'policyCapabilities' => ['roles.manage'], ...],
   ['id' => 'settings-updates',    'label' => 'Обновления',   'iconId' => 'refresh',
    'group' => 'system', 'route' => '#/settings/updates',    'order' => 6,
    'policyCapabilities' => ['roles.manage'], ...],
   ```
   Существующие `admin-audit`, `about`, `notifications` сдвигаются на `order` 7/8/9.
   Все шесть пунктов — `'type' => 'section'` с `presentation: rail/topbar/bottom/drawer`
   как у прежнего `settings`.
2. **Сохранение старого URL.** `#/settings` остаётся маршрутом и ведёт на `SettingsIndex`,
   который редиректит на первый доступный раздел через `firstVisibleRoute()`.
   Это страхует закладки и внешние ссылки.
3. **Роутинг во фронтенде.** Зарегистрировать шесть отдельных lazy-маршрутов вместо `views.settings`:
   ```ts
   '/settings/modules/:code?'  → SettingsModules
   '/settings/mail/:tab?'      → SettingsMail
   '/settings/messengers'      → SettingsMessengers
   '/settings/docs'            → SettingsDocs
   '/settings/database'        → SettingsDatabase
   '/settings/updates'         → SettingsUpdates
   '/settings'                 → SettingsIndex   (редирект)
   '/settings/general'         → редирект на '/organization'
   ```
4. В `App.svelte` заменить проверку прав `isSettingsRoute && !can(...) && !can(...) ...`
   на проверку по реестру: если у пользователя нет ни одного доступного раздела —
   «Нет доступа», иначе страница сама проверит своё право и покажет `NoAccess`.

**Приёмка:**

- В группе «Система» ровно девять пунктов в описанном порядке; «Настройки» больше нет.
- Пункты скрываются по правам: без `roles.manage` нет «Модулей», «Базы данных», «Обновлений».
- Каждый URL открывается напрямую (перезагрузка) и рендерит свою шапку.
- `#/settings` редиректит на первый доступный раздел, `#/settings/general` — на `#/organization`.
- Пользователь без прав на раздел видит «Нет доступа», а не пустой экран.
- `nav-search.test.ts` / `command-palette.test.ts` зелёные (группа «Система» сохраняет подпись).

---

## Этап 3 — `SettingsModules.svelte`

**Новый файл:** `frontend/src/views/settings/SettingsModules.svelte`

**Что переносим из `Settings.svelte`:**

- `moduleItems`, `modulesLoading`, `modulesError`, `loadModuleItems`, `syncModuleItems`,
  `onModulesSaved`, `openModule`, `toggleModule`, `moduleCode`, `activeModule`, `moduleMenuItems`.
- Шапку: `PageToolbar` с `ToolbarMenu` выбора модуля в `leading`, статус модуля и тоггл в `meta`.
- Контент: `<ModuleSettings />` (или `<Admin section="modules" ... />`).

**Что меняем:**

1. Загрузка — только модули (`GET /admin/modules`), без `getSystemSettings`, `getEmailSettings`
   и прочего. `appSettings.load()` вызывается после сохранения модуля, как сейчас.
2. Убрать `tab`, `visibleSettingsTabs`, `activeTitle` — заголовок берётся из `activeModule.title`.
3. Если `moduleCode` в URL невалиден — редирект на первый модуль (перенос `$effect` в локальную
   логику страницы).

**Приёмка:**

- `/settings/modules/requests` — шапка «Заявки», меню модулей, карточки параметров и доступа.
- Переключение модуля через меню не перезагружает страницу.
- Сохранение модуля обновляет шапку (статус «Модуль включён/отключён»).
- В сетевой панели при открытии страницы нет запросов `/admin/settings/email`, `/admin/settings/database`.

---

## Этап 4 — `SettingsMail.svelte`

**Новый файл:** `frontend/src/views/settings/SettingsMail.svelte`

**Что переносим:**

- SMTP-форма (`settings`, `portInput`, `password`, `testTo`, `checkConnection`, `saveSettings`, `sendTest`).
- Шаблоны (`templates`, `templateCode`, `templateSubject`, `templateBody`, `saveCurrentTemplate`).
- Расписания (`schedules`, `managers`, `editingId`, `schedule*`, `submitSchedule`, `removeSchedule`,
  `sendSchedule`, `startEdit`, `resetScheduleForm`, `frequencyLabel`).
- Очередь (`queue`, `queueBusy`, `clearQueueAction`).

**Что меняем:**

1. Подразделы `smtp | templates | schedules | queue` переезжают из `tab` в `ToolbarMenu`
   в шапке (`leading` или `tabs`), как уже сделано для модулей.
2. Загрузка — только почтовые данные и **только для активного подраздела**:
   - `smtp` → `getEmailSettings()`;
   - `templates` → `listTemplates()`;
   - `schedules` → `listSchedules()` + `listManagers()`;
   - `queue` → `listQueue()`.
3. `mailEnabled === false` → страница показывает «Почта отключена» вместо форм.

**Приёмка:**

- Все четыре подраздела открываются по прямому URL (`/settings/mail/smtp` и т. д.).
- Открытие «SMTP» не запрашивает очередь и расписания.
- Тест отправки письма и проверка соединения работают.

---

## Этап 5 — `SettingsMessengers.svelte`, `SettingsDocs.svelte`

**Новые файлы:** `frontend/src/views/settings/SettingsMessengers.svelte`,
`frontend/src/views/settings/SettingsDocs.svelte`

**Мессенджеры** (`messengers.manage`):

- Переносим `messengerChannels`, `messengerTokens`, `messengerWebhookUrls`, `messengerChecks`,
  `refreshMessengers`, `saveMessenger`, `checkMessenger`, `removeMessengerToken`, `registerWebhook`.
- Шапка через `SettingsShell`: `PageToolbar title="Мессенджеры"` + действие «Обновить».
- Контент: карточки MAX/Telegram как сейчас.

**Документы** (`settings.manage`):

- Выносим редактор из `Admin.svelte` (`docs`, `docCode`, `docTitle`, `docBody`, `saveDoc`,
  `selectDoc`, `docPlaceholders`, `listLegalDocuments`) в отдельный компонент
  `frontend/src/lib/components/settings/LegalDocumentsEditor.svelte`.
- Шапка через `SettingsShell`: `PageToolbar title="Документы"` + `ToolbarMenu` выбора документа в `leading`
  (вместо списка кнопок внутри карточки).
- `Admin.svelte` начинает использовать тот же `LegalDocumentsEditor` для `section="docs"`.

**Приёмка:**

- `/settings/messengers` — карточки каналов, сохранение токена, проверка, webhook.
- `/settings/docs` — выбор документа в меню шапки, сохранение текста.
- `Admin.svelte` (`/admin`) по-прежнему работает.

---

## Этап 6 — `SettingsDatabase.svelte`, `SettingsUpdates.svelte`

**Новые файлы:** `frontend/src/views/settings/SettingsDatabase.svelte`,
`frontend/src/views/settings/SettingsUpdates.svelte`

**База данных** (`roles.manage`):

- Переносим `db`, `dbPort`, `dbPassword`, `databasePayload`, `checkDatabase`, `saveDatabase`.
- Шапка через `SettingsShell`: `PageToolbar title="База данных"` + действия «Проверить подключение» / «Сохранить»
  в слоте `primary`.
- Контент: одна карточка с формой и подсказкой про `database.json.bak`.

**Обновления** (`roles.manage`):

- Переносим `updateCheck`, `updateStatus`, `updateBusy`, `updateStarting`, `updateError`,
  `updateNotice`, `updateChecked`, `updatePoll`, `checkForUpdates`, `startUpdate`,
  `startUpdatePolling`, `stopUpdatePolling`, `pollUpdateStatus`, `updateStateLabel`.
- Шапка через `SettingsShell`: `PageToolbar title="Обновления"` + кнопка «Проверить обновления» в `actions`,
  «Обновить до X» в `primary`.
- Автопроверка при входе (`$effect` на `tab === 'updates'`) переезжает в `onMount` страницы.
- `onDestroy` → `stopUpdatePolling()`.

**Приёмка:**

- `/settings/database` — проверка подключения и сохранение.
- `/settings/updates` — проверка при открытии, статус и лог обновления.
- Уход со страницы обновлений останавливает polling (проверить в сетевой панели).

---

## Этап 7 — удаление `Settings.svelte` и чистка

**Что делаем:**

1. Удалить `frontend/src/views/Settings.svelte` после переноса всех разделов.
2. Обновить `frontend/src/views/index.ts` (реестр lazy-views): `settings` → шесть новых записей.
3. `frontend/src/lib/dev/page-badges.ts`: `settingsBadgeId` продолжает работать
   (`SETTINGS-MODULES-REQUESTS`, `SETTINGS-MAIL-SMTP`), но вызывается теперь из каждой страницы.
4. Удалить стили `.settings-sidebar`, `.settings-nav*`, `.settings-layout`, `.settings-main`
   и медиазапросы, которые обслуживали внутренний сайдбар.
5. Проверить `frontend/src/lib/components/layout/AppShell.svelte` и мобильный drawer:
   шесть новых пунктов должны корректно попадать в группу «Система», не ломая прокрутку меню
   на телефоне (сейчас в группе 4 пункта, станет 9).

**Приёмка:**

- `grep -r "views/Settings.svelte"` пусто.
- `npm run build` — чанки `SettingsModules`, `SettingsMail`, … вместо одного `Settings`.
- Мобильный drawer: группа «Система» прокручивается, все 9 пунктов доступны.

---

## Этап 8 — тесты и документация

**Файлы:**

- `frontend/src/lib/settings/sections.test.ts` (новый) — видимость разделов по правам.
- `frontend/src/views/settings/settings-pages.test.ts` (новый) — статические проверки:
  каждая страница содержит `SettingsShell` и `PageToolbar`, не содержит `{#if tab ===`.
- `frontend/src/lib/components/layout/page-toolbar.test.ts` — заменить `Settings.svelte`
  на шесть новых страниц в списке мигрированных.
- `api/tests/` — тест навигации: группа `system` содержит девять пунктов в ожидаемом порядке
  и правильные `policyCapabilities`.
- `docs/ui.md` — раздел «Настройки»: описать шесть страниц и пункты группы «Система».
- `AGENTS.md` — ссылка на этот план.
- `docs/settings-modules-requests-header-plan.md` — пометка, что `Settings.svelte` заменён.

**Приёмка:**

- `npm run check` — 0 ошибок.
- `npm test` — все тесты зелёные (303 → ~320).
- PHP-тесты навигации — зелёные.
- `npm run build` — OK.
- Скриншоты desktop/mobile каждой из шести страниц + бокового меню с группой «Система».

---

## Итоговая структура

```
api/src/Navigation/NavigationRegistry.php   ← 6 пунктов вместо 1 в группе «Система»
frontend/src/
  lib/settings/sections.ts                 ← реестр разделов, прав и navId
  lib/components/settings/
    SettingsShell.svelte                   ← шапка PageToolbar + контент (без сайдбара)
    ModuleSettings.svelte                  ← (есть)
    LegalDocumentsEditor.svelte            ← вынесен из Admin.svelte
  views/settings/
    SettingsIndex.svelte                   ← редирект /settings → первый раздел
    SettingsModules.svelte
    SettingsMail.svelte
    SettingsMessengers.svelte
    SettingsDocs.svelte
    SettingsDatabase.svelte
    SettingsUpdates.svelte
  views/Settings.svelte                    ← удаляется
```

```
┌──────────────────────────────────────────────────────────────┐
│ [≡]  Модули                     [⋮ Заявки]                  │
│      Модуль включён                       [Отключить]        │
│      ──────────────────────────────────────────────────────  │
│      ┌────────────────────────────────────────────────────┐  │
│      │ Параметры                                          │  │
│      │ ...                                                │  │
│      │                                    [Сохранить]     │  │
│      └────────────────────────────────────────────────────┘  │
│      ┌────────────────────────────────────────────────────┐  │
│      │ Доступ по ролям                                    │  │
│      │ [Администратор] [Менеджер] [Пользователь]          │  │
│      └────────────────────────────────────────────────────┘  │
└──────────────────────────────────────────────────────────────┘
```

Боковое меню приложения (группа «Система»):

```
СИСТЕМА
  Модули
  Почта
  Мессенджеры
  Документы
  База данных
  Обновления
  Журнал аудита
  О программе
  Уведомления
```

## Вне scope

- Прочие группы навигации (`work`, `stock`, `analytics`, `org`) не меняются.
- Страница `/organization` («Настройки организации») не затрагивается.
- API-эндпоинты и права доступа — без изменений. В `NavigationRegistry` меняется только
  состав пунктов группы `system`.
- Разделение `Admin.svelte` на `/admin` — только в части переиспользования `LegalDocumentsEditor`.
