> Исторический документ: описывает этап 1.x. Актуальная информация по релизу 2.0.0 — в [RELEASE-2.0.md](RELEASE-2.0.md).

# План: переделка шапки STK-IMPORT (Tablist → ToolbarMenu)

Дата: 2026-12-02. Статус: **реализовано**.
Файл: `frontend/src/views/StockImport.svelte` (маршрут `#/stocks/import`).
Эталон: `ItemEdit.svelte`, `WarehouseCard.svelte`, `Stocks.svelte`.

## Зачем

Шапка уже использует `PageToolbar`, но разделы «Загрузка / История» по-прежнему живут в
слоте `tabs` как `role="tablist"`, а «Обновить историю» — отдельной кнопкой в карточке.
Это расходится с эталоном: навигация, разделы и действия страницы — в одном `ToolbarMenu`.

## Что делаем

### 1. Каркас шапки

- Убрать слот `tabs` и целиком перенести управление в слот `actions`:
  `<ToolbarMenu label="Разделы импорта" … menuAlign="end" />`.
- `PageToolbar title="Импорт остатков из 1С" actionsLabel="Разделы импорта"`.
- `meta` не нужен: у страницы нет статуса сущности.

### 2. Состав меню (`itemMenuItems`, `$derived.by`)

| Пункт | Условие | Иконка | Поведение |
|-------|---------|--------|-----------|
| Назад к номенклатуре | всегда | `arrow-left` | `router.navigate('/stocks')` |
| разделитель | всегда | — | `separator: true` |
| Загрузка | всегда | `import` | radio → `selectTab('import')` |
| История | всегда | `history` | radio → `selectTab('history')` |
| разделитель | всегда | — | `separator: true` |
| Обновить историю | `tab === 'history'` | `refresh` | `loadHistory()`, `disabled = historyLoading` |

- `triggerLabel` = название текущего раздела, `triggerIcon` = его иконка.
- `?tab=import|history` по-прежнему синхронизируется в `selectTab` — поведение не меняется.
- Кнопка «Обновить» убирается из `.card-head` истории: обновление доступно из меню.
- `focusTab()` после импорта должен переводить фокус на триггер меню, а не на исчезнувший
  `role="tab"`.

### 3. Доступность и стили

- Удалить импорт `tablist`, `role="tablist"`, `role="tab"`, `aria-selected`, `aria-controls`,
  `tabindex` на вкладках, `role="tabpanel"`/`aria-labelledby` на панелях и `id="import-tab-*"`.
- Как якори оставить `id="import-panel-upload"` / `id="import-panel-history"`; `tabindex="0"`
  с панелей снять, чтобы не было a11y-предупреждения о неинтерактивном элементе.
- Удалить мёртвые стили `.import-tabs`, `.import-tab*`, `.card-head` и media-query
  `prefers-reduced-motion` для вкладок; добавить `.import-menu` с скрытием подписи на ≤480 px.

### 4. Документация и проверки

- Добавить раздел STK-IMPORT в `docs/ui.md`, ссылку на план — в `AGENTS.md`.
- `npm run check && npm test && npm run build`.
- Скриншоты desktop/mobile для «Загрузка» и «История» с открытым меню; проверить переключение
  разделов, `?tab=`, Escape/фокус и отсутствие переполнения.

## Вне scope

Форма загрузки, сопоставление типов цен, API импорта, история и права не меняются.

## Критерий готовности

Шапка STK-IMPORT использует `PageToolbar` + один `ToolbarMenu`, legacy-`tablist` и кнопка
«Обновить» удалены, пункты меню соответствуют таблице, `svelte-check` 0/0, тесты и сборка
зелёные, скриншоты desktop/mobile без переполнения, `docs/ui.md` обновлён.
