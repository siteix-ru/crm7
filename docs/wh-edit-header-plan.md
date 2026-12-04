> Исторический документ: описывает этап 1.x. Актуальная информация по релизу 2.0.0 — в [RELEASE-2.0.md](RELEASE-2.0.md).

# План: переделка шапки WH-EDIT (PageToolbar + ToolbarMenu)

Дата: 2026-12-02. Статус: **реализовано**.
Файл: `frontend/src/views/WarehouseCard.svelte` (маршруты `#/stocks/warehouses/new` и
`#/stocks/warehouses/:id/edit`; WH-NEW использует тот же компонент).
Эталон: `ItemEdit.svelte`, `ItemCard.svelte`, `ClientCard.svelte`.

## Зачем

Сейчас в шапке карточки склада:

- legacy-`.page-hero` с рамкой/фоном;
- отдельная ссылка-стрелка «К списку складов»;
- `h1` + подзаголовок `.sub` + бейдж статуса;
- сегментированный `role="tablist"` из иконок-кнопок «Основное / Контакты / Цены / Доступ»;
- удаление лежит внизу рядом с «Сохранить».

Это расходится с эталоном: плоская шапка, навигация/разделы/деструктивные действия — в одном
`ToolbarMenu`, submit-контрол остаётся внизу.

## Что делаем

### 1. Каркас шапки

- Заменить `<div class="page-hero">…</div>` на
  `<PageToolbar title={isNew ? 'Новый склад' : warehouse?.name ?? 'Склад'} … />`.
- `description` — прежний подзаголовок: «Заполните данные склада» или
  `тип склада + ' · По умолчанию'`.
- `meta` — «Склад» + статусный бейдж (`Новый` / `Активен` / `Отключён` / `Загрузка…`).
  `actionsLabel="Разделы и действия склада"`.

### 2. Состав меню (`itemMenuItems`, `$derived.by`)

| Пункт | Условие | Иконка | Поведение |
|-------|---------|--------|-----------|
| Назад к списку | всегда | `arrow-left` | `router.navigate('/stocks/warehouses')` |
| разделитель | всегда | — | `separator: true` |
| Основное | `canEditWarehouse` | `overview` | radio → `tab = 'main'` |
| Контакты | `canEditWarehouse` | `user` | radio → `tab = 'contacts'` |
| Цены | `canEditWarehouse && appSettings.pricesEnabled` | `price` | radio → `tab = 'prices'` |
| Доступ | `canManageAccess` | `key` | radio → `tab = 'access'` |
| разделитель | если есть действия | — | `separator: true` |
| Удалить | `!isNew && canDeleteWarehouse` | `trash` | `removeWarehouse()`, `disabled = busy` |

- `triggerLabel` = название текущего раздела, `triggerIcon` = его иконка, `menuAlign="end"`.
- Radio-пункты заменяют `tablist`; `$effect` сбрасывает `tab`, если раздел стал недоступен
  (например, выключены цены или нет прав на редактирование).
- «Удалить» переезжает из нижнего `.edit-actions` в это же меню: это действие страницы,
  а не submit формы. «Сохранить/Создать склад» и индикатор dirty остаются внизу.
- Действия добавления/удаления пользователей в разделе «Доступ» остаются на месте.

### 3. Чистка стилей и доступности

- Удалить импорт `tablist`, все `role="tablist"`/`role="tab"`/`aria-selected`, иконки-кнопки
  и legacy-селекторы `.page-hero`, `.head`, `.head-title`, `.head-actions`, `.tab-icons`,
  `.back`, локальный `h1`, `.sub` и их media-query.
- Добавить `.item-meta` и `.item-menu`; на ≤480 px скрыть подпись триггера, как в STK-ITEM-EDIT.
- Панели уже не имеют `role="tabpanel"` — ARIA-правок в контенте не требуется.

### 4. Документация и проверки

- Добавить раздел WH-EDIT в `docs/ui.md`, ссылку на план — в `AGENTS.md`.
- `npm run check && npm test && npm run build`.
- Скриншоты desktop/mobile WH-EDIT и WH-NEW с открытым меню; проверить переключение
  разделов, Escape/фокус и отсутствие переполнения.

## Вне scope

Поля формы, проверки прав, API, цены, доступ по пользователям и бэкенд не меняются.

## Критерий готовности

Шапка WH-EDIT/WH-NEW построена на `PageToolbar` + одном `ToolbarMenu`, legacy-стрелка,
иконки-вкладки и нижняя кнопка «Удалить» удалены, пункты меню соответствуют таблице,
`svelte-check` 0/0, тесты и сборка зелёные, скриншоты desktop/mobile без переполнения,
`docs/ui.md` обновлён.
