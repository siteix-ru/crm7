# План: переделка шапки STK-TYPE-EDIT (PageToolbar + ToolbarMenu)

Дата: 2026-12-02. Статус: **реализовано**.
Файл: `frontend/src/views/StockTypeEdit.svelte` (маршруты `#/stocks/types/new` и `#/stocks/types/:id`).
Эталон: `ItemEdit.svelte`, `WarehouseCard.svelte`, `ClientCard.svelte`.

## Зачем

Сейчас в шапке типа номенклатуры:

- legacy-`.hero.page-hero`;
- отдельная кнопка-стрелка «Вернуться к типам»;
- generic `h1` «Редактировать тип номенклатуры» + подзаголовок `.sub`;
- иконка-кнопка «Удалить» без подписи, с подсказкой причины блокировки;
- ссылка «Все позиции типа →» живёт отдельно в карточке «Состав типа».

Нужна плоская шапка, где навигация и действия собраны в одном меню, а submit-контролы
остаются в форме.

## Что делаем

### 1. Каркас шапки

- `<div class="hero page-hero">…</div>` → `<PageToolbar … />`.
- `title` — для существующего типа его название (`type?.title`), для нового — «Новый тип
  номенклатуры», во время загрузки — «Тип номенклатуры».
- `description` — прежний подзаголовок про название/описание и код.
- `meta` — «Тип номенклатуры» + бейдж статуса: «доступен» / «отключён» (по `enabled`).
  `actionsLabel="Действия типа номенклатуры"`.

### 2. Состав меню (`itemMenuItems`, `$derived.by`)

| Пункт | Условие | Иконка | Поведение |
|-------|---------|--------|-----------|
| Назад к списку | всегда | `arrow-left` | `router.navigate('/stocks/types')` |
| разделитель | если есть действия | — | `separator: true` |
| Все позиции типа | `!isNew && items.length > 0` | `stocks` | `openItems()`, `dialog: true` |
| Удалить | `!isNew` | `trash` | `removeType()`, `title = deleteTitle`, `disabled = saving \|\| deleting \|\| positions_count > 0 \|\| is_last` |

- Разделов/tab нет, поэтому триггер меню подписан «Действия» (`triggerLabel="Действия"`,
  `triggerIcon="more"`, `menuAlign="end"`).
- Причина блокировки удаления переносится в `ToolbarMenuItem.title` — поле уже есть в
  `ToolbarMenu.svelte`.
- Ссылка «Все позиции типа →» убирается из `.card-head`: открытие модалки доступно из меню.
- «Сохранить/Создать тип» и «Отмена» остаются в форме.

### 3. Чистка стилей

Удалить мёртвые селекторы `.hero`, `.head`, `.icon-btn`, `.back`, `.head-text`, `h1`, `.sub`,
`.head-actions`, `.link-btn` и media-query для `.head-actions`. Добавить `.item-meta`,
`.item-menu`, `.status`. На ≤480 px скрыть подпись триггера, как в других шапках.

### 4. Документация и проверки

- Добавить раздел STK-TYPE-EDIT в `docs/ui.md`, ссылку на план — в `AGENTS.md`.
- `npm run check && npm test && npm run build`.
- Скриншоты desktop/mobile для нового и существующего типа с открытым меню; проверить
  открытие модалки «Все позиции типа», Escape/фокус и отсутствие переполнения.

## Вне scope

Поля формы, проверки enabledLocked, API, список типов и бэкенд не меняются.

## Критерий готовности

Шапка STK-TYPE-EDIT и STK-TYPE-NEW построена на `PageToolbar` + одном
`ToolbarMenu`, legacy-стрелка и иконка удаления убраны, пункты меню соответствуют таблице,
`svelte-check` 0/0, тесты и сборка зелёные, скриншоты desktop/mobile без переполнения,
`docs/ui.md` обновлён.
