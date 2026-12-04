> Исторический документ: описывает этап 1.x. Актуальная информация по релизу 2.0.0 — в [RELEASE-2.0.md](RELEASE-2.0.md).

# Волна 5: зачистка legacy-стилей и тестов

Дата: 2026-12-02. Статус: **реализовано**.

Финальная волна плана [`legacy-headers-migration-plan.md`](legacy-headers-migration-plan.md).

## Что сделано

### `frontend/src/app.css`

Удалены неиспользуемые правила legacy-шапки:

- `.page-hero`, `.page-hero .head`, `.page-hero h1`, `.page-hero .sub`,
  `.page-hero .head-text`, `.page-hero .head-actions`;
- селектор `.page-hero .back` (в правилах `.page-icon-btn` и hover);
- медиа-запрос `@media (max-width: 400px)` с правилами `.page-hero`,
  `.page-hero .head-text`;
- `.page-hero` и `.page-hero:hover` из блока
  `@media (prefers-reduced-motion: no-preference)` — мягкий отклик остался
  на `.card` и `.view-mode-card`.

**Оставлен** `.page-icon-btn` — он используется страницей `Legal.svelte`
(вне `AppShell`, центрированная справка со стрелкой «Назад»). У неё нет
`PageToolbar` по замыслу, и трогать её не входит в scope миграции шапок.

### `frontend/src/views/Settings.svelte` (позже удалён)

Селектор `.page > :not(.page-hero)` заменён на `.page > *`: legacy-класса
больше нет, а поведение (ограничение ширины прямых потомков) сохранено.
2026-12-03 файл удалён при разделении настроек на шесть страниц; актуальная
структура описана в `docs/settings-split-pages-plan.md`.

### Тесты

- `lib/components/ui/visual-refinement.test.ts` — проверка hover-тени перенесена
  с `.page-hero:hover` на `.card:hover`.
- `lib/components/layout/page-toolbar.test.ts` — в список «is used by all migrated
  pages, without legacy page headers» добавлены 14 страниц всех четырёх волн:
  `ClientNew`, `StaffNew`, `SubstitutionNew`, `RequestNew`, `PriceTypeEdit`,
  `StockGroupEdit`, `SubstitutionEdit`, `WarehouseView`, `Profile`,
  `ManagerProfile`, `About`. Тест проверяет наличие `<PageToolbar` и отсутствие
  `<div class="page-hero"` / `<div class="page-head"`.
- `lib/components/ui/modern-design.test.ts` — без изменений: `.page-icon-btn svg`
  остаётся актуальным для Legal.

### Инструмент проверки

`frontend/tools/header-check/check.mjs` — добавляет скриншоты и программные
проверки 14 переведённых страниц на desktop 1440 px и mobile 390 px:

- ровно один `h1` внутри `.page-toolbar`;
- legacy-шапки нет;
- нет горизонтального переполнения;
- подпись триггера скрыта на мобильном;
- Escape закрывает меню и возвращает фокус на триггер;
- у ABOUT меню не требуется.

## Итог миграции

Из 10 файлов с `.page-hero` переведено 10 (включая ABOUT). Дополнительно
переведён `ManagerProfile`, у которого шапки не было вовсе. `Settings`
намеренно оставлен как рабочее пространство с боковым меню.

Вне `AppShell` остаются центрированные страницы входа, регистрации, сброса
пароля, `NotFound` и `Legal` — им плоская шапка не нужна.

## Проверка

- `npm run check` — 0 ошибок, 0 предупреждений;
- `npm test` — 303/303;
- `npm run build` — успешно;
- `grep -rn "page-hero" frontend/src` — только проверка в `page-toolbar.test.ts`,
 asserting отсутствия;
- визуальная проверка Settings и Legal — боковое меню, заголовок раздела,
 стрелка «Назад» и отсутствие горизонтального переполнения.

## Вне scope

Бэкенд, права доступа, бизнес-логика и тексты не меняются.
