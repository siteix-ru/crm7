# План: разделение `/settings` на отдельные страницы

## Текущее состояние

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

Сайдбар настроек остаётся, но становится **навигацией между страницами**, а не переключателем вкладок.

## Ограничения и допущения

- Бэкенд не меняется: `GET/POST /api/v2/admin/*` остаются как есть. Разделение — чисто фронтенд.
- Права доступа не меняются: `roles.manage` → модули/БД/обновления, `mail.manage`/`mail.send` →
  почта, `messengers.manage` → мессенджеры, `settings.manage` → документы.
- URL сохраняются обратно совместимыми: `/settings/modules/requests`, `/settings/mail/smtp` и т. д.
  работают как раньше. `#/settings` редиректит на первый доступный раздел.
- `#/admin` (stand-alone `Admin.svelte` с вкладками) сохраняется для обратной совместимости,
  но после разделения `Admin.svelte` перестаёт быть «страницей настроек» и остаётся только
  тонкой обёрткой `ModuleSettings` для legacy-маршрута.
- Демо-режим (`appSettings.demoMode`) — без изменений.

---

## Этап 1 — общий каркас: `SettingsLayout` + реестр разделов

**Новые файлы:**

- `frontend/src/lib/settings/sections.ts` — единый реестр разделов:
  ```ts
  export type SettingsSection =
    | 'modules' | 'mail' | 'messengers' | 'docs' | 'database' | 'updates';

  export interface SettingsSectionDef {
    code: SettingsSection;
    title: string;
    icon: string;
    route: (sub?: string) => string;
    /** Кто видит раздел в сайдбаре. */
    can: () => boolean;
    /** Первый подраздел, если раздел требует sub. */
    firstSub?: () => string | null;
  }

  export const settingsSections: SettingsSectionDef[] = [...];
  export function visibleSections(): SettingsSectionDef[];
  ```
  Функция `can()` читает `auth` и `appSettings` — так права описаны в одном месте вместо
  `visibleSettingsTabs` внутри `Settings.svelte`.

- `frontend/src/lib/components/settings/SettingsLayout.svelte` — каркас страницы:
  - пропсы: `section: SettingsSection`, `title`, `description?`, `leading?`, `meta?`, `actions?`,
    `children` (сниппет контента);
  - рендерит `.settings-layout` → `aside.settings-sidebar` (список из `visibleSections()`,
    активный пункт — текущий `section`) + `.settings-main` → `PageToolbar` + контент;
  - держит общие стили сайдбара (переносятся из `Settings.svelte`).

**Что делаем:**

1. Вынести из `Settings.svelte` в `sections.ts` массив `settingsTabs`, `visibleSettingsTabs`
   и функцию `can` для каждого раздела.
2. Вынести разметку `.settings-layout` / `.settings-sidebar` / `.settings-main` в `SettingsLayout`.
3. `SettingsLayout` принимает готовые `title`/`meta`/`actions`, чтобы каждая страница сама
   собирала свою шапку через `PageToolbar` (через слоты-сниппеты), но с одинаковым каркасом.

**Приёмка:**

- `SettingsLayout` рендерит сайдбар из реестра; активный пункт подсвечен.
- Разделы, недоступные по правам, в сайдбар не попадают.
- Тест `settings-sections.test.ts`: для каждой роли набор видимых разделов совпадает с текущим
  поведением (модули/БД/обновления — только `roles.manage`, и т. д.).

---

## Этап 2 — роутинг: раздел = страница

**Файлы:**

- `frontend/src/App.svelte`
- `frontend/src/lib/router.svelte.ts` (если нужна регистрация маршрутов)

**Что делаем:**

1. Зарегистрировать шесть отдельных lazy-маршрутов вместо одного `views.settings`:
   ```ts
   '/settings/modules/:code?'  → SettingsModules
   '/settings/mail/:tab?'      → SettingsMail
   '/settings/messengers'      → SettingsMessengers
   '/settings/docs'            → SettingsDocs
   '/settings/database'        → SettingsDatabase
   '/settings/updates'         → SettingsUpdates
   ```
2. `/settings` (без раздела) — маленький `SettingsIndex.svelte`: редирект на первый доступный
   раздел (`router.navigate(..., true)`), без рендера контента.
3. `/settings/general` — по-прежнему редирект на `/organization` (перенести из `$effect`
   в обработчик маршрута).
4. В `App.svelte` заменить проверку прав `isSettingsRoute && !can(...) && !can(...) ...`
   на проверку по реестру разделов: если у пользователя нет ни одного доступного раздела —
   «Нет доступа», иначе пусть страница сама проверит своё право и покажет `NoAccess`.

**Приёмка:**

- Каждый URL открывается напрямую (перезагрузка страницы) и рендерит свою шапку.
- `/settings` редиректит на первый доступный раздел.
- `/settings/general` редиректит на `/organization`.
- Пользователь без прав на раздел видит «Нет доступа», а не пустой экран.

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
- Шапка: `PageToolbar title="Мессенджеры"` + действие «Обновить».
- Контент: карточки MAX/Telegram как сейчас.

**Документы** (`settings.manage`):

- Выносим редактор из `Admin.svelte` (`docs`, `docCode`, `docTitle`, `docBody`, `saveDoc`,
  `selectDoc`, `docPlaceholders`, `listLegalDocuments`) в отдельный компонент
  `frontend/src/lib/components/settings/LegalDocumentsEditor.svelte`.
- Шапка: `PageToolbar title="Документы"` + `ToolbarMenu` выбора документа в `leading`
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
- Шапка: `PageToolbar title="База данных"` + действия «Проверить подключение» / «Сохранить»
  в слоте `primary`.
- Контент: одна карточка с формой и подсказкой про `database.json.bak`.

**Обновления** (`roles.manage`):

- Переносим `updateCheck`, `updateStatus`, `updateBusy`, `updateStarting`, `updateError`,
  `updateNotice`, `updateChecked`, `updatePoll`, `checkForUpdates`, `startUpdate`,
  `startUpdatePolling`, `stopUpdatePolling`, `pollUpdateStatus`, `updateStateLabel`.
- Шапка: `PageToolbar title="Обновления"` + кнопка «Проверить обновления» в `actions`,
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
4. Удалить неиспользуемые импорты и стили, которые переехали в `SettingsLayout`.

**Приёмка:**

- `grep -r "views/Settings.svelte"` пусто.
- `npm run build` — чанки `SettingsModules`, `SettingsMail`, … вместо одного `Settings`.

---

## Этап 8 — тесты и документация

**Файлы:**

- `frontend/src/lib/settings/sections.test.ts` (новый) — видимость разделов по правам.
- `frontend/src/views/settings/settings-pages.test.ts` (новый) — статические проверки:
  каждая страница содержит `SettingsLayout` и `PageToolbar`, не содержит `{#if tab ===`.
- `frontend/src/lib/components/layout/page-toolbar.test.ts` — заменить `Settings.svelte`
  на шесть новых страниц в списке мигрированных.
- `docs/ui.md` — раздел «Настройки»: описать шесть страниц и общий сайдбар.
- `AGENTS.md` — ссылка на этот план.
- `docs/settings-modules-requests-header-plan.md` — пометка, что `Settings.svelte` заменён.

**Приёмка:**

- `npm run check` — 0 ошибок.
- `npm test` — все тесты зелёные (303 → ~320).
- `npm run build` — OK.
- Скриншоты desktop/mobile каждой из шести страниц.

---

## Итоговая структура

```
frontend/src/
  lib/settings/sections.ts                 ← реестр разделов и прав
  lib/components/settings/
    SettingsLayout.svelte                  ← сайдбар + шапка + контент
    ModuleSettings.svelte                  ← (есть)
    LegalDocumentsEditor.svelte            ← вынесен из Admin.svelte
  views/settings/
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
│ [≡] Настройки      │  Модули        [⋮ Заявки]              │
│                    │  Модуль включён        [Отключить]      │
│  Модули      ←     │  ─────────────────────────────────────  │
│  Почта             │  ┌───────────────────────────────────┐  │
│  Мессенджеры       │  │ Параметры                         │  │
│  Документы         │  │ ...                               │  │
│  База данных       │  │                     [Сохранить]   │  │
│  Обновления        │  └───────────────────────────────────┘  │
└──────────────────────────────────────────────────────────────┘
```

## Вне scope

- Глобальная навигация приложения (`NavigationRegistry.php`) не меняется: пункт «Настройки»
  по-прежнему ведёт на `/settings`.
- Страница `/organization` («Настройки организации») не затрагивается.
- API и права доступа — без изменений.
- Разделение `Admin.svelte` на `/admin` — только в части переиспользования `LegalDocumentsEditor`.
