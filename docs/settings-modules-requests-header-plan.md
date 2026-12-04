> Исторический документ: описывает этап 1.x. Актуальная информация по релизу 2.0.0 — в [RELEASE-2.0.md](RELEASE-2.0.md).

# План переделки страницы SETTINGS-MODULES-REQUESTS

## Исполнение (завершено 2026-12-02)

- `frontend/src/lib/components/settings/ModuleSettings.svelte` — выделен компонент карточки модуля.
- `frontend/src/views/Admin.svelte` — использует `<ModuleSettings />`, удалены inline-карточки и legacy-стили.
- `frontend/src/views/Settings.svelte` — `PageToolbar` + `ToolbarMenu` выбора модуля, статус модуля и тоггл в `meta`, сайдбар упрощён (нет сворачивающихся подменю).
- Добавлен `frontend/src/lib/components/settings/ModuleSettings.test.ts`, обновлён `page-toolbar.test.ts`.
- `npm run check` 0 ошибок, `npm run build` OK, `npx vitest run` 313/313.
- Деплой на test-стенд: `sha-6901304`, health OK.

> Позднее `Settings.svelte` был удалён: разделы разнесены по шести страницам
> (см. [`settings-split-pages-plan.md`](settings-split-pages-plan.md)). Описанная
> здесь шапка жива в `views/settings/SettingsModules.svelte`; сайдбар настроек
> больше не существует — навигация перешла в группу «Система» бокового меню.

## Текущее состояние

Страница `/settings/modules/requests` (и все остальные модули) рендерится через:

- `Settings.svelte` — общий layout настроек: боковое меню разделов, заголовок `h1` в `.settings-main-head`,
  роутинг `/settings/modules/:code`, загрузка списка модулей.
- `Admin.svelte` — собственно карточка модуля: тоггл «Включён/Отключён», блок параметров (`sales.enabled`,
  `sla.reaction_hours`, `sla.resolution_hours`, `stock.reserve_enabled`, `stock.allow_zero`),
  группы доступа с `MultiSelect` и стрелками reorder, общая кнопка «Сохранить» внизу.

Проблемы:

1. Шапка не как на остальных страницах — нет `PageToolbar`/`ToolbarMenu`.
2. В одной карточке смешаны: статус модуля, бизнес-настройки и роли. Найти нужное сложно.
3. У каждой группы доступа — отдельный `MultiSelect` со стрелками reorder; роли выбираются в выпадающем
   списке, что не даёт быстрой картины «кому что доступно».
4. Подсказка о сохранении/отмене висит в фиксированном футере; статус изменений не очевиден.
5. Нет быстрого переключения между модулями — нужно идти в боковое меню «Модули → ...».
6. Страница `/settings/modules/:code` и стенд-алон `/admin` (`Admin.svelte` с `embedded=false`)
   используют разную шапку, хотя контент одинаковый.

## Цель

Привести `/settings/modules/requests` (и заодно весь модульный раздел) к единому проектному виду:

- плоская шапка `PageToolbar` + одно `ToolbarMenu`;
- настройка проще и удобнее: статус, параметры и доступ в отдельных карточках;
- роли показываться как набор переключателей (чипсы/тогглы), а не `MultiSelect`;
- переключение между модулями — через меню шапки;
- сохранение по карточке, а не одна общая кнопка внизу страницы;
- сохранить боковое меню настроек и работу `Admin.svelte` в stand-alone режиме.

## Ограничения и допущения

- Бэкенд-контракт `GET/POST /api/v2/admin/modules` остаётся без изменений.
- Перемещение групп (`moveModuleGroup`) используется только в API и больше не нужно в UI —
  порядок групп определяется бэкендом; сохраним функцию, но уберём стрелки.
- `warehouses` остаётся обязательным и disabled.
- Демо-режим (`appSettings.demoMode`) оставляет поля только для чтения.
- Боковое меню настроек (`settings-sidebar`) сохраняем — оно общее для всех `/settings/*`.

---

## Этап 1 — подготовка и извлечение компонента

**Файлы:**

- `frontend/src/views/Admin.svelte`
- `frontend/src/views/Settings.svelte`
- `frontend/src/lib/components/settings/ModuleSettings.svelte` (новый)

**Что делаем:**

1. Вынести рендеринг одного модуля из `Admin.svelte` в отдельный компонент `ModuleSettings.svelte`.
   Пропсы:
   - `module: ModuleItem` (реактивный — mutates in place, как сейчас)
   - `roles: ModuleRole[]`
   - `canManage: boolean`
   - `demo: boolean`
   - `onsave: (module: ModuleItem) => Promise<void>`
2. `Admin.svelte` продолжает рендерить `ModuleSettings` внутри списка `visibleModules`,
   но теряет общий футер «Сохранить/Отменить» — каждый модуль сохраняется сам.
3. `Settings.svelte` в режиме `/settings/modules/:code` встраивает `ModuleSettings`
   вместо текущего `<Admin section="modules" .../>`.
4. Удалить `syncModuleItems` / `onModulesSaved` callbacks, заменить на событие сохранения
   внутри `Settings.svelte` с последующим `loadModuleItems(true)` и `appSettings.load()`.

**Приёмка:**

- `npm run check` 0 ошибок.
- `npm test` 303/303.
- Страница `/settings/modules/requests` открывается, данные загружаются.

---

## Этап 2 — шапка страницы модуля

**Файлы:**

- `frontend/src/views/Settings.svelte`
- `frontend/src/lib/components/settings/ModuleSettings.svelte`

**Что делаем:**

1. В `Settings.svelte` для `tab === 'modules'` заменить `.settings-main-head` на `PageToolbar`:
   - `leading` — иконка модуля (брать из карты `moduleIcons` по `moduleCode`, fallback `'types'`).
   - `title` — название модуля, например «Заявки».
   - `description` — описание модуля + статус-чип (Включён / Отключён).
   - `meta` — переключатель `Switch` включения модуля (disabled для `warehouses`).
   - `ToolbarMenu` в слоте `menu`: radio-пункты для каждого модуля из `moduleItems`;
     текущий отмечен галочкой; нажатие ведёт на `#/settings/modules/:code`.
2. Убрать тоггл включения изнутри `ModuleSettings` — он теперь в шапке.
3. Убрать вложенное меню модулей из бокового сайдбара: пункт «Модули» ведёт сразу на
   `#/settings/modules/:firstCode` и не разворачивается. Это упрощает сайдбар и убирает
   дублирование с меню шапки.
4. Stand-alone `Admin.svelte` (`/admin`) оставляем с простой шапкой `PageToolbar title="Администрирование"`
   и собственными вкладками «Модули / Документы».

**Приёмка:**

- Desktop/mobile-скриншоты: шапка визуально как `WarehouseView`/`Profile`,
  подпись меню скрыта на ≤480 px.
- Escape закрывает меню и возвращает фокус на триггер.
- При открытии `/settings/modules/requests` в шапке активен «Заявки».
- Переход между модулями работает без перезагрузки страницы.

---

## Этап 3 — редизайн карточки настроек модуля

**Файл:** `frontend/src/lib/components/settings/ModuleSettings.svelte`

**Что делаем:**

Разбить контент на 3 карточки (`card`) вместо одной огромной `module-card`:

### Карточка 1 — «Параметры заявок»

- `sales.enabled` — переключатель (toggle/switch) вместо чекбокса.
- `sla.reaction_hours` и `sla.resolution_hours` — два поля ввода в одном ряду.
- `stock.reserve_enabled`, `stock.allow_zero`, `stock.track_lots_default` — переключатели.
- Все поля disabled, если модуль отключён или демо.
- Кнопка «Сохранить» внизу карточки; состояние `dirty`/`saved` показывать рядом с кнопкой.

### Карточка 2 — «Доступ по ролям»

- Для каждой группы (`module.groups`) отрисовать секцию:
  - заголовок — название группы;
  - подзаголовок — `description`;
  - набор чипсов/тогглов ролей: нажатая роль включена, не нажатая — выключена.
    Это заменяет `MultiSelect` и делает видимым текущий доступ без открытия списка.
- Убрать стрелки reorder (см. допущение выше).
- Для `requests` — 6 групп: замещения/чужие, просмотр, создание, изменение, комментирование,
  назначение менеджеров.
- Для модулей с плоским списком capabilities без групп (`module.capabilities.length > 0` и
  `groups.length === 0`) — одна секция «Возможности модуля» с чипсами-ролями на каждую capability.
- Кнопка «Сохранить» внизу карточки.

### Карточка 3 — «Общий доступ к модулю» (опционально)

- `module.levels` — роли, у которых модуль виден в принципе.
- Это верхнеуровневый переключатель; если роль не отмечена здесь, группы из карточки 2
  для неё не имеют значения.
- Реализация: чипсы ролей. Сохранение вместе с карточкой 2.

> Для модуля `requests` карточку 3 можно не выводить отдельно, а показывать как
> строку «Модуль доступен ролям: [Администратор] [Менеджер] ...» над карточкой 2,
> если `module.levels` не совпадает с объединением групп.

**Удаляемые стили:**

- `.module-card`, `.module-head`, `.module-title-row`, `.module-status`, `.module-required-badge`,
  `.module-desc`, `.module-actions`, `.module-off-note`, `.module-settings`, `.module-settings-grid`,
  `.module-check`, `.module-access`, `.module-access-head`, `.module-group`, `.module-group-head`,
  `.module-group-heading`, `.module-group-title`, `.module-group-desc`, `.module-group-order`,
  `.module-order-btn`, `.module-footer`, `.module-save-state`, `.module-footer-actions`.
- Заменяем на стандартные `.card`, `.grid`, `.field`, `.label`, `.checkbox`, `.actions`.

**Приёмка:**

- Все параметры `requests` сохраняются и читаются корректно.
- В демо-режиме кнопки сохранения disabled.
- Нет горизонтального переполнения на 390 px.

---

## Этап 4 — упрощение бокового меню настроек

**Файл:** `frontend/src/views/Settings.svelte`

**Что делаем:**

1. Убрать сворачивающееся подменю у «Модули» и «Почта».
2. «Модули» — обычный пункт, ведущий на `#/settings/modules/:firstCode`.
3. «Почта» — обычный пункт, ведущий на `#/settings/mail/:firstTab`.
4. Удалить состояния `modulesExpanded`, `mailExpanded`, `moduleCode` (переходим на URL-роутинг).
5. Упростить `$effect`, который сейчас управляет expanded- и redirect-логикой.

**Приёмка:**

- Сайдбар не дублирует меню шапки.
- Переход «Настройки → Модули» открывает первый доступный модуль.
- Тест `design-system.test.ts` проходит (он проверяет `max-height: 168px` у `.settings-sidebar` —
  оставляем правило, оно всё ещё актуально для короткого списка разделов).

---

## Этап 5 — сохранение и отмена по карточкам

**Файл:** `frontend/src/lib/components/settings/ModuleSettings.svelte`

**Что делаем:**

1. Внутри `ModuleSettings` заводим локальный `draft` клона `module`, чтобы «Отмена» не откатывала
   все модули в `Admin.svelte`.
2. При изменении любого поля внутри карточки — карточка помечается `dirty`.
3. Кнопка «Сохранить» в каждой карточке сохраняет только этот модуль (`saveModules([draft])`).
4. Кнопка «Отмена» сбрасывает `draft` из исходного `module`.
5. После успешного сохранения эмитим `onsave`, чтобы `Settings.svelte` перезагрузил список модулей
   и `appSettings.load()`.
6. Удаляем общий футер `module-footer` из `Admin.svelte`.

**Приёмка:**

- Изменение параметров и ролей сохраняется.
- Отмена возвращает прежние значения.
- В `Admin.svelte` (stand-alone `/admin`) каждый модуль тоже сохраняется независимо.

---

## Этап 6 — тесты и документация

**Файлы:**

- `frontend/src/lib/components/settings/ModuleSettings.svelte` (новый)
- `frontend/src/lib/components/settings/ModuleSettings.test.ts` (новый)
- `frontend/src/lib/components/layout/page-toolbar.test.ts`
- `frontend/src/lib/components/ui/design-system.test.ts`
- `docs/settings-modules-requests-header-plan.md` (этот файл)
- `docs/ui.md`
- `AGENTS.md`

**Что делаем:**

1. Добавить юнит-тест `ModuleSettings.test.ts`:
   - рендер с `module=requests`, выбор роли в группе, вызов `saveModules`;
   - отключение модуля блокирует поля;
   - `warehouses` нельзя отключить.
2. В `page-toolbar.test.ts` добавить `Settings.svelte` и `ModuleSettings.svelte` в список
   страниц без `page-hero` (для `Settings` — проверяем, что в разделе модулей нет legacy-шапки).
3. Обновить `docs/ui.md`: добавить раздел «Настройки → Модули» с описанием шапки,
   карточек и чипсов ролей.
4. Обновить `AGENTS.md`: ссылка на этот план.

**Приёмка:**

- `npm run check` 0 ошибок.
- `npm test` — 303/303 + новые тесты.
- `npm run build` OK.
- Скриншоты desktop/mobile.

---

## Итоговая структура страницы `/settings/modules/requests`

```
┌─────────────────────────────────────────────────────────────┐
│ [≡] Настройки   │  [icon] Заявки          [⋮] Модули       │
│                 │  Создание и ведение заявок...  [switch]   │
│  Модули         │  Включён                                  │
│  Клиенты        │                                           │
│  ...            │  ┌─────────────────────────────────────┐  │
│                 │  │ Параметры заявок                    │  │
│                 │  │  [sales.enabled]                    │  │
│                 │  │  SLA реакции: [ 2 ]  SLA решения... │  │
│                 │  │  [reserve] [allow_zero] [track_lots]│  │
│                 │  │                        [Сохранить]  │  │
│                 │  └─────────────────────────────────────┘  │
│                 │  ┌─────────────────────────────────────┐  │
│                 │  │ Доступ по ролям                     │  │
│                 │  │ Замещения и управление чужими...    │  │
│                 │  │ [Админ] [Тех.админ]        [Сохранить]│ │
│                 │  │ ...                                 │  │
│                 │  └─────────────────────────────────────┘  │
└─────────────────────────────────────────────────────────────┘
```

## Вне scope

- Глобальные настройки почты, базы данных, обновлений, мессенджеров — остаются как есть;
  затронут только раздел «Модули».
- Изменение бэкенда не требуется.
- Страницы `/admin` stand-alone — затронуты минимально (используется тот же `ModuleSettings`).
