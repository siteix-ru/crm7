> Исторический документ: описывает этап 1.x. Актуальная информация по релизу 2.0.0 — в [RELEASE-2.0.md](RELEASE-2.0.md).

# План: переделка шапки STK-ITEM-EDIT (меню по образцу STK-LIST / CLI-CARD)

Дата: 2026-12-02. Статус: **реализовано**.
Файл: `frontend/src/views/ItemEdit.svelte`. Эталон: `PageToolbar` + `ToolbarMenu` в
`Stocks.svelte` (STK-LIST), `ClientCard.svelte` (CLI-CARD), `RequestCard.svelte` (REQ-CARD).
Контракт эталона: `docs/reference-requests.md` §7, `docs/ui.md` «Карточка клиента».

## Зачем

Сейчас в шапке `#/stocks/items/:id/edit`:

- legacy-блок `.hero.page-hero` с собственной рамкой/фоном;
- отдельная стрелка «Назад»;
- `h1` + бейдж «деактивирована»;
- две иконки-кнопки без подписей: активировать/деактивировать и удалить (с disabled по причинам);
- отдельный сегментированный `role="tablist"` с вкладками «Основное / Остатки / Цены / Состав».

Это расходится с эталоном: в STK-LIST/CLI-CARD/REQ-CARD шапка плоская, все действия и
разделы собраны в **одном** `ToolbarMenu`, иконок без подписей в шапке нет.

## Что делаем

### 1. Каркас шапки

- Заменить `<div class="hero page-hero">…</div>` на плоский
  `<PageToolbar title={…} actionsLabel="Разделы и действия номенклатуры">`.
- `title` — имя номенклатуры (`isNew ? 'Новая номенклатура' : name || 'Редактирование номенклатуры'`).
- `meta` — «Номенклатура» + бейдж «деактивирована» (как в CLI-CARD: статус в meta, а не в h1).
- `actions` — один `<ToolbarMenu label="Разделы и действия номенклатуры" … />`.

### 2. Состав меню (`itemMenuItems`, $derived.by)

Порядок как в CLI-CARD: навигация → разделы → действия.

| Пункт | Условие | Иконка | Поведение |
|-------|---------|--------|-----------|
| Назад к списку | всегда | `arrow-left` | `goBack()` (первый пункт) |
| разделитель | всегда | — | `separator: true` |
| Основное | всегда | `overview` | radio → `selectTab('main')` |
| Остатки | `!isNew` | `stocks` | radio → `selectTab('levels')` |
| Цены | `!isNew && pricesEnabled && priceColumns.length > 0` | `price` | radio → `selectTab('prices')` |
| Состав | `isSet` | `group` | radio → `selectTab('composition')` |
| разделитель | если есть действия | — | `separator: true` |
| Активировать / Деактивировать | `!isNew && canDeactivate` | `check-circle` / `close-circle` | `toggleActive()`, `disabled = statusBusy || deactivateBlocked !== null` |
| Удалить | `!isNew && canDelete` | `trash` | `deleteItem()`, `disabled = statusBusy || deleteBlocked !== null` |

- `triggerLabel` = название текущего раздела, `triggerIcon` = его иконка, `menuAlign="end"` — как в CLI-CARD.
- Радио-пункты используют `radio: true` + `checked: tab === id`; `ToolbarMenu` сам обеспечивает
  стрелки/Home/End/Escape и возврат фокуса на триггер.
- Причины блокировки (`deactivateBlockReason`, `deleteBlockReason`) сейчас видны в `title` иконок.
  Для сохранения этой информации **расширить `ToolbarMenuItem` полем `title?: string`** и вывести его как
  `title` на кнопке пункта меню (изменение в `src/lib/components/layout/ToolbarMenu.svelte`, без смены API остальных).
- Сохранение/Отмена остаются в футере формы (`<div class="actions">`): это submit-контролы формы,
  а не действия шапки; прятать основное действие в меню нецелесообразно. Пункт «Сохранить» в меню **не добавляем**.

### 3. Доступность и разметка

- Удалить `role="tablist"`, `use:tablist`, `role="tab"`, `aria-selected`, `aria-controls`, `tabindex`
  и сами кнопки вкладок — их заменяют radio-пункты меню.
- У панелей снять `role="tabpanel"` и `aria-labelledby="item-tab-*"` (ссылки на исчезнувшие id),
  оставить `id="item-panel-*"` как якоря. В CLI-CARD такие панели — обычные `<section>/<div>`.
- Убрать импорт `tablist` (`src/lib/a11y/tablist.ts`), если после замены не используется.
- Сохранить `$effect`, сбрасывающий `tab` на `main`, если раздел стал недоступен (например,
  новая номенклатура или выключенные цены).
- Опционально (по образцу CLI-CARD): синхронизировать выбранный раздел с `?tab=`; сделать только если
  не усложняет роутинг — иначе оставить как есть и зафиксировать отклонение в `docs/ui.md`.

### 4. Чистка стилей

Удалить мёртвые селекторы `.hero`, `.head`, `.head-text`, `.back`, `.head-actions`, `.icon-btn`,
`.header-tabs`, `.tab` и их media-query (проверить `svelte-check` на 0 warnings, как после прошлого фикса).
Оставить `.page`, `.form`, стили таблиц/фото/модалок.

### 5. Документация

- Добавить короткий раздел «Карточка номенклатуры (STK-ITEM-EDIT)» в `docs/ui.md`: плоский `PageToolbar`,
  одно меню, порядок пунктов, бейдж статуса в meta, футер формы.
- Ссылку на этот план добавить в `AGENTS.md` в раздел «Документация».

### 6. Проверки

- `cd frontend && npm run check && npm test && npm run build` (0/0, 303 теста).
- Скриншоты через `playwright-core` + Chrome: desktop, мобильный 390 px, открытое меню,
  вкладка «Остатки», страница создания `/stocks/items/new`.
- Проверить вручную/скриншотами: заголовок один, меню открывается/закрывается, radio-пункт активен,
  Escape возвращает фокус, недоступные действия `disabled` с причиной, на ≤480 px нет переполнения.
- API/бэкенд не трогаем.

## Вне scope

Поля формы, логика сохранения, права доступа, цены/остатки, бэкенд и миграции не меняются.

## Критерий готовности

Шапка STK-ITEM-EDIT построена на `PageToolbar` + одном `ToolbarMenu`,legacy-иконки и сегментированный
`tablist` удалены, пункты меню соответствуют таблице выше, `svelte-check` 0/0, тесты и сборка зелёные,
скриншоты desktop/mobile без переполнения, `docs/ui.md` обновлён.
