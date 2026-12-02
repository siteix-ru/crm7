# План переделки оставшихся legacy-шапок на `PageToolbar` + `ToolbarMenu`

Дата: 2026-12-02. Статус: **реализация идёт; волна 1 закрыта**.

## Контекст

Эталон шапки — `PageToolbar` + одно `ToolbarMenu`. Уже переведены: REQ-LIST, CLI-LIST,
STAFF-LIST, STK-LIST, WH-LIST, REP-LIST, CART, AUDIT-LOG, NOTIFY, ORG-SETTINGS, REP-MY,
STK-LOTS, STK-IMPORT, STK-TYPE-EDIT, STK-ITEM-EDIT, STK-ITEM-CARD, WH-EDIT/WH-NEW,
REQ-CARD, CLI-CARD, STAFF-CARD.

Цель — довести до эталонного каркаса оставшиеся страницы и убрать legacy-стили
`.page-hero` из `app.css`, когда они станут не нужны.

## Реестр legacy-шапок

Проверено: `frontend/src/views/*.svelte` — 44 файла, маршруты — `frontend/src/App.svelte`,
идентификаторы страниц — `frontend/src/lib/dev/page-badges.ts`.

Итого legacy-разметку `.page-hero` / `.hero.page-hero` содержат **10 файлов**: девять из
реестра ниже плюс `About.svelte` (волна 4). Остальные 34 файла используют `PageToolbar`
или находятся вне `AppShell`.

| # | Страница | Файл | Маршрут | Badge | Что в шапке сейчас |
| --- | --- | --- | --- | --- | --- |
| 1 | Профиль сотрудника | `Profile.svelte` | `/profile` | `PROFILE` | `.page-hero` + аватар + `h1` + роль + `tablist` из 4 иконок (Профиль / Уведомления / Безопасность / Сессии) |
| 2 | Новая заявка | `RequestNew.svelte` | `/requests/new` | `REQ-NEW` | `.page-hero` + стрелка «Назад» + `h1` + подпись + иконка «Создать клиента» + иконка «Удалить черновик» |
| 3 | Новый клиент | `ClientNew.svelte` | `/clients/new` | `CLI-NEW` | `.page-hero` + стрелка «Назад» + `h1` + подпись |
| 4 | Новый сотрудник | `StaffNew.svelte` | `/staff/new` | `STAFF-NEW` | `.page-hero` + стрелка «Назад» + `h1` + подпись |
| 5 | Новое замещение | `SubstitutionNew.svelte` | `/staff/substitutions/new` | `STAFF-SUBST-NEW` | `.page-hero` + стрелка «Назад» + `h1` + подпись |
| 6 | Замещение | `SubstitutionEdit.svelte` | `/staff/substitutions/:id` | `STAFF-SUBST-EDIT` | `.page-hero` + стрелка «Назад» + `h1` + подпись + иконка удаления |
| 7 | Группа номенклатуры | `StockGroupEdit.svelte` | `/stocks/groups/new`, `/stocks/groups/:id` | `STK-GROUP-NEW`, `STK-GROUP-EDIT` | `.hero.page-hero` + стрелка + `h1` + подпись + иконка удаления |
| 8 | Тип цены | `PriceTypeEdit.svelte` | `/stocks/price-types/new`, `/stocks/price-types/:id` | `STK-PRICE-TYPE-NEW`, `STK-PRICE-TYPE-EDIT` | `.hero.page-hero` + стрелка + `h1` + подпись + иконка удаления |
| 9 | Просмотр склада | `WarehouseView.svelte` | `/stocks/warehouses/:id` | `WH-VIEW` | `.page-hero` + стрелка + `h1` + подпись + иконка «Редактировать»; ниже отдельный `.tabs` (Основное / Контакты / Цены / Доступ) |

### Отдельно: страницы вне `AppShell` (не переделываются)

`Login`, `Register`, `ForgotPassword`, `ResetPassword`, `Legal`, `NotFound` — это
центрированные формы и справка вне каркаса приложения. Собственная шапка им не нужна,
`PageToolbar` там не применяется.

### Пограничные случаи (проверены, переделке подлежат частично)

- `ManagerProfile.svelte` (`/users/:id`, `USER-PROFILE`) — шапки в стиле `PageToolbar` нет
  вообще: отдельный ряд с кнопкой «Назад» (`page-icon-btn`) и карточка с аватаром, `h1`,
  ролью и должностью. Переводится целиком: аватар → `leading`, ФИО → `title`,
  роль → `description`, должность → `meta`; кнопка «Назад» и «Написать в чат» → меню.
- `Settings.svelte` (`/settings/*`) — это не карточка, а рабочее пространство с левым
  меню разделов; собственный `h1` в `.settings-main-head` — это заголовок выбранного
  раздела, а не шапка страницы. **Не переделывается**, но требует отдельного решения:
  перенести `h1` в `PageToolbar` или оставить как есть.
- `About.svelte` (`/about`, `ABOUT`) — `.page-hero` с одним `h1` «О программе» и без
  действий. Переводится на `PageToolbar` (одна строка, без меню) либо оставляется
  как есть — решение при реализации.
- `Chat.svelte` — `PageToolbar` уже есть; кнопка «Назад» и `tablist` внутри — это
  шапка переписки и переключатель в модалке, а не шапка страницы. Не переделывается.
- `RequestCard`, `ClientCard` — `PageToolbar` уже есть; найденные `.head-actions`,
  `.hero-badges`, `.items-head-right` — это блоки внутри карточки. Не переделываются.
- `PriceTypes`, `StockGroups` — `PageToolbar` есть, `.back` в слоте `leading` —
  намеренная навигация назад, эталонный приём. Не переделываются.

## Целевой каркас

Общая схема для всех девяти страниц:

```
<PageToolbar title={...} description={...} actionsLabel="Разделы и действия ...">
  {#snippet leading()}   — аватар, если он есть в текущей шапке
  {#snippet meta()}      — статус / состояние, если оно было в шапке
  {#snippet actions()}   — одно <ToolbarMenu items={...} menuAlign="end" />
</PageToolbar>
```

Правила:

- ровно один `h1` в шапке, без рамки, фона и тени (плоский `PageToolbar`);
- «Назад» — пункт меню (первый), а не отдельная кнопка; если у страницы есть
  `returnTo` из контекста навигации — учитывается;
- разделы страницы — radio-пункты (`role="menuitemradio"`) в том же меню; слот `tabs`
  используется только там, где разделов много и они не помещаются в меню;
- разрушительные действия (удаление) — в меню, с причиной блокировки в `title`
  и `disabled` на время операции;
- иконки-иконки действий в карточках (`icon-btn` у строк) не трогаем — это действия
  конкретной записи, а не шапки;
- на ≤480 px подпись триггера скрывается, остаются иконка и стрелка;
- `h1` переносит длинные слова без пробелов (`overflow-wrap: anywhere` — уже добавлен
  в `PageToolbar`).

## Порядок реализации

Волны выстроены по сложности: сначала однотипные «форма + назад», затем карточки с
разделами и разрушительными действиями.

### Волна 1 — «форма + назад» (4 страницы) — ✅ сделано

`ClientNew` → `StaffNew` → `SubstitutionNew` → `RequestNew`

Подробности и результаты проверок — в
[`wave1-new-pages-header-plan.md`](wave1-new-pages-header-plan.md).

У всех одинаковая структура: `.page-hero` со стрелкой, `h1` и подписью. Пункт меню:
«Назад к списку». У `RequestNew` дополнительно: «Создать клиента» и «Удалить черновик»
(последнее — только для черновика, `disabled` при `draftBusy`).

Отдельно для `RequestNew`: страница открывается из карточки клиента как
`/requests/new?client=…&returnTo=…`, но стрелка «Назад» сейчас всегда ведёт на
`#/requests` и контекст возврата теряет. При переделке пункт «Назад» должен
учитывать `returnTo` через `normalizeReturnTo` — как уже сделано в STAFF-CARD и CLI-CARD.

### Волна 2 — «форма + назад + удаление» (3 страницы) — ✅ сделано

`PriceTypeEdit` → `StockGroupEdit` → `SubstitutionEdit`

Подробности и результаты проверок — в
[`wave2-edit-pages-header-plan.md`](wave2-edit-pages-header-plan.md).

Меню: «Назад к списку» → «Удалить» (для существующей записи). Причина блокировки удаления
в `title`, `disabled` при `saving`/`deleting`/непустом составе.

Ссылка «Все позиции группы →» из карточки «Состав группы» в `StockGroupEdit` переносится
в меню (как уже сделано в STK-TYPE-EDIT). В `PriceTypeEdit` такого блока нет — состав
типа цен не отображается, поэтому пункт не добавляется.

Отличие `SubstitutionEdit`: кнопка удаления доступна только для активного замещения
(`item.is_active`), а её подпись меняется по дате начала — «Удалить замещение» для
будущего и «Завершить замещение» для уже начавшегося. Эта логика (`editable`, `deleteTitle`)
переносится в меню без изменений, а не сворачивается в один пункт.

### Волна 3 — карточки с разделами (2 страницы) — ✅ сделано

`WarehouseView` → `Profile`

Подробности и результаты проверок — в
[`wave3-cards-header-plan.md`](wave3-cards-header-plan.md).

`WarehouseView`: «Назад к управлению складами» → radio-разделы «Основное / Контакты /
Цены / Доступ» → «Редактировать склад». Отдельный `.tabs` под шапкой удаляется.

`Profile`: самый сложный случай — аватар, 4 раздела и свайп-жест.
Меню: radio-разделы «Профиль / Уведомления / Безопасность / Сессии»; раздел
«Уведомления» скрыт, когда нет доступных событий. Свайп (`swipeTabs`) сохраняется
и продолжает переключать `tab`.

### Волна 4 — решения по пограничным страницам (3 страницы) — ✅ сделано

`ManagerProfile` → `About` → `Settings`

Подробности и результаты проверок — в
[`wave4-boundary-pages-header-plan.md`](wave4-boundary-pages-header-plan.md).
USER-PROFILE и ABOUT переведены на `PageToolbar`; SETTINGS намеренно оставлена
как рабочее пространство с левым меню разделов.

### Волна 5 — зачистка

- удалить `.page-hero` и связанные правила из `frontend/src/app.css`
  (`.page-hero`, `.page-hero .head`, `.page-hero h1`, `.page-hero .sub`,
  `.page-hero .head-text`, `.page-hero .head-actions`, `.page-hero .back`);
- обновить `visual-refinement.test.ts` — он проверяет `.page-hero:hover` с
  `box-shadow: var(--shadow-md)`; после удаления правило нужно перенести на `.card`
  или переписать проверку;
- обновить `page-toolbar.test.ts`: добавить девять новых файлов в список
  «is used by all migrated pages, without legacy page headers»;
- дополнить `docs/ui.md` разделами по каждой переделанной странице;
- на каждую страницу — отдельный короткий plan-документ в `docs/`, ссылка в `AGENTS.md`
  (как для STK-ITEM-EDIT / STK-ITEM-CARD / WH-EDIT / STK-TYPE-EDIT / STK-IMPORT /
  STAFF-CARD).

## Приёмка для каждой страницы

- `npm run check` — 0 ошибок, 0 предупреждений;
- `npm test` — 303/303 (или больше, если добавлены тесты);
- `npm run build` — успешно;
- скриншоты desktop (1440 px) и mobile (390 px), с закрытым и открытым меню:
  нет горизонтального переполнения, подпись триггера скрыта на ≤480 px;
- Escape закрывает меню и возвращает фокус на триггер;
- переключение разделов работает, недоступный раздел сбрасывается `$effect`-ом;
- «Назад» ведёт на ожидаемый маршрут, `returnTo` учитывается;
- разрушительное действие недоступно ровно в тех же случаях, что и до переделки.

## Вне scope

Бэкенд, права доступа, состав карточек и модалок, бизнес-логика и тексты не меняются.
Переделка ограничена шапкой и её переносом в `ToolbarMenu`.
