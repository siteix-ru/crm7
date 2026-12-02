# Спека: единицы хранения/продажи и контрол количества номенклатуры

Статус: **ФАЗЫ 1–2 РЕАЛИЗОВАНЫ; ФАЗА 3 — ТОЧНОСТЬ 10 ЗНАКОВ** (см. §Реализовано). Дата: 2026-12-02.

Источник: запрос пользователя. Контекст: на `/cart` ввод `0` сейчас поднимается до `0.001`
(`cart.svelte.ts` `Math.max(0.001, ...)`), минимальный шаг/единица **захардкожены**
(`min="0.001"`, `step="0.001"`, `toFixed(3)`, `±1`), единица у номенклатуры **одна** (`nomenclature.UNIT`),
**настроек количества для номенклатуры нет**. Связанные коммиты: `4522e01`
(«Корзина — ввод 0 спрашивает удаление позиции, удаление с подтверждением»), `60919e0`, `991d760`, `906e53f`.

> Примеры-кейсы из запроса: товар **хранится в тоннах**, продаётся **в граммах**;
> **хранится в литрах**, продаётся **частями по 1 мл**. Такие настройки должны быть **указаны
> где-то, например в карточке позиции**, и **учитываться в корзине**, при **добавлении
> номенклатуры в заявку** и при **изменении количества в заявке**.

---

## Реализовано (Фаза 1, честно по факту кода)

**Коммиты:** `74acac2` (спека), `f26ce41`, `a7c6410`, `4feca6b`, `1805a34`, `cefc713`.

### Backend

- **`094_nomenclature_units_qty.sql`** аддитивно: `UNIT_STORAGE`,`UNIT_SALE`,`QTY_STEP`(0.001),
  `QTY_MIN`(0.001),`SALE_TO_STORAGE_FACTOR`(1, decimal(20,9)),`PRICE_UNIT` + backfill `UNIT`.
- **`App\Stocks\UnitConversion`** (`factor`,`toStorage`,`fromStorage`,`roundToStep`,`STORAGE_PRECISION=10` (было 5),`DEFAULT_*`,`format`,...).
  **Важно:** `App\Support\Decimal` — целочисленный 5-знаковый, **без** `multiply/divide/round`, не принимает >5 знаков/`1e-6`;
  `UnitConversion` намеренно **не** опирается на `Decimal`, использует `float`+`PHP_ROUND_HALF_UP`+5 знаков; сток-остаток
  остаётся на `Decimal`. 
- **`StocksRepository::nomenclatureQty()` / `updateNomenclatureQty()`**; `findLevel` + поля.
- **`StocksService::normalizeQtyFields()` + `positiveQty()`**; валидация `qty_step>0`,`qty_min>0`,`factor>0`, длины ≤50, `422`;
  `UNIT`-fallback; `UNIT_STORAGE→UNIT`, `UNIT_SALE→UNIT_STORAGE`, `PRICE_UNIT→null`; сохранение в `createItem`/`updateItem`.
- **Вывод** `StocksService::level(...)` `item`: `name_sid`,`unit_storage`,`unit_sale`,`qty_step`,`qty_min`,`sale_to_storage_factor`,`price_unit`.
- **`RequestItems::normalize`**: опционально `quantity_sale`,`unit_sale`; `quantity<=0→skip` (BC).
- **`RequestService::normalizeItems` + `applyQtyRules()` + `resolveNameSid()`**: per-item `qty_min/qty_step`, `quantity_sale→storage`,
  canonical `quantity`=storage, `unit`=`unit_storage`, снимки `quantity_sale`,`unit_sale`,`unit_storage`,`conversion_factor`,`qty_step`,`qty_min`;
  `StockReservationService::apply/aggregate` **не менялся**; `POST /requests`, `POST /requests/{id}/edit`, `POST /requests/{id}/items`.
- `php -l` чисто; `php api/bin/migrate.php` применено `094`; на `crm_local` колонки+backfill проверены.

### Frontend

- **`frontend/src/lib/qty.ts`**: `QtyMeta` (camelCase **и** snake_case),`qtyStep`,`qtyMin`,`conversionFactor`,`unitSale`,`unitStorage`,
  `round`,`roundToStep`,`toStorage`,`fromStorage`,`parseQty`, дефолты `0.001/0.001/1/5`, `STORAGE_PRECISION`. + `qty.test.ts`.
- `StockLevel`/`StockItemPayload` типы.
- **`ItemEdit`**: секция «Единицы и количество» (`UNIT`/`UNIT_STORAGE`,`UNIT_SALE`,`QTY_STEP`,`QTY_MIN`,`SALE_TO_STORAGE_FACTOR`,`PRICE_UNIT`), load/save.
  **UI-упрощение:** `Единица измерения` == `Единица хранения`; одно поле внутри блока, **`unit` (`UNIT`) == `UNIT_STORAGE`**;
  `UNIT_STORAGE` колонка **сохранена (BC), синхронизирована `=UNIT`**, отдельный ввод `unit_storage` **не нужен**;
  отдельная только `Единица продажи` `UNIT_SALE`; `unit_storage` output `UNIT_STORAGE?:UNIT`.
- **`Cart`/`cart.svelte.ts`**: `CartItem`+поля; `min/step={qtyMin/qtyStep}`; `±qtyStep`; `roundToStep`; **`Math.max(qty_min,...)`**;
  `Math.max(0.001,...)`→`qty_min`; `min=0.001→qtyMin`; **`0→удалить→отмена→qty_min`** (связка с `4522e01`, был `1`);
  `cart.add` принимает/передаёт поля; `Stocks`/`ItemCard` wiring; `4522e01` сохранён.
- **`RequestNew`**: `changeRowQuantity`→`roundToStep(±qtyStep)`, `qty_min`; `Math.max(0,...)`→`qty_min`.
- **`RequestCard`**: `saveItemQty`→`roundToStep(qtyStep/qtyMin)`, сервер перепроверит.
- `npm run check` 0/0, `npm test` 295, `npm run build` OK.

### Остатки / не в этой итерации (честно)

- **Цены `PricingService`/`PriceService::sum` не пере-проводились.** `PRICE_UNIT` хранится/отдаётся/редактируется,
  default=`unit_sale`, `price`-семантика сохранена; для `unit_sale==unit_storage`+`factor=1` суммы не меняются. 
  **Полная price-basis rewiring** (`price * quantity_в_price_unit`, конвертация) + `request_items`-снимки в БД = **Фаза 2** (§6/§11).
- **`request_items`-снимки** `QUANTITY_SALE`... сейчас in-memory; **БД-колонки `request_items` = Фаза 2**.
- **`nomenclature_composition`, `set`, лоты `track_lots`, per-warehouse `stock_levels`, `units`-каталог** = Фазы 2–3 (§5/§8/§11).
- **`0→удалить` в `RequestCard`/`RequestNew`** не добавлено (в `RequestCard` `quantity<=0` отклоняется); в корзине работает.
### Backend (факт после Фаз 1–3)

- `stock.allow_zero`, `stock_reserve_enabled`, `sales_enabled`, `QUANTITY_AVAILABLE>=0`, `QUANTITY>0` не трогались.
- `Decimal` и `EPSILON` **изменены в Фазе 3**: `Decimal::SCALE=10` (строковая арифметика), `EPSILON=1e-9`;
  подробности — §«Реализовано: точность 10 знаков».

### Реализовано: Фаза 2 (снимки в БД + цена по `PRICE_UNIT`)

**Backend**

- **`095_request_items_qty_snapshots.sql`** (аддитивная): `UNIT_STORAGE`,`UNIT_SALE`,`QUANTITY_STORAGE`,`QUANTITY_SALE`,
  `CONVERSION_FACTOR`,`QTY_STEP`,`QTY_MIN`,`PRICE_UNIT` в `request_items`; backfill существующих строк
  (`QUANTITY_STORAGE=quantity`, `UNIT_*=unit`, `CONVERSION_FACTOR=1`). Применена на `crm_local`.
- **`RequestRepository::createItems`/`itemsForRequests`**: пишут/читают все снимки; `unit_storage`/`unit_sale`/`quantity_sale`
  отдаются в API (fallback на `unit`/`quantity` для старых строк).
- **`RequestService::applyQtyRules`**: `price_unit` (default `unit_sale`) попадает в снимки; исправлен латентный TypeError:
  `UnitConversion::roundToStep()` возвращает строку, теперь приводится к `float` перед `toStorage()`
  (путь `quantity_sale` раньше не вызывался, поэтому баг не проявлялся).
- **`RequestService::itemLine`**: текст позиции показывает количество в единице продажи, когда она отличается от единицы
  хранения (иначе — как раньше, в storage).
- **`App\Prices\PriceQuantity`** (новый): `quantityForPrice()` — `price_unit == unit_sale → quantity_sale`,
  `== unit_storage → quantity_storage`, пусто → `quantity_sale ?? quantity`, неизвестная единица → `quantity_sale`; `sum()`.
- **`PriceService::decorateItems`/`previewRows`** считают сумму через `PriceQuantity`, в позицию добавлен `price_quantity`.
  При выключенных ценах — прежний `null`.

**Frontend**

- **`lib/cart-request.ts`** (новый): `cartItemToRequestItem()` — корзина хранит количество в единице продажи, в API уходят
  `quantity_sale` + `unit_sale` + каноническое `quantity` (storage).
- **`Cart`** — `payload()` через `cartItemToRequestItem`; итог/текст позиции — в единице продажи.
- **`RequestNew`/`ItemsPicker`** — позиции из подборщика и из корзины несут снимки единиц; проверка остатка сравнивает
  в одной единице.
- **`RequestCard`** — `qtyText` показывает единицу продажи; модал количества работает в единице продажи (`qty_step/qty_min`
  из позиции), `itemPayload` отправляет `quantity_sale` + пересчитанный storage; `openPicker`/`itemsMatchDetail` сравнивают
  позиции в единице продажи (иначе любая позиция с `unit_sale != unit_storage` считалась изменённой).
- **`lib/qty.ts`**: `quantityForPrice()` (зеркало PHP) + `QtyMeta` принимает `null` для `qty_step/qty_min/factor`.

**Проверки**

- `api/tests/price-unit-quantity.php` — 11 проверок (BC, backfill, sale/storage/unknown `price_unit`, `price=null`, мусор).
- `frontend/src/lib/cart-request.test.ts` — 8 тестов (BC, конвертация, округление, `quantityForPrice`).
- Локальный стенд (`crm_local`, временные данные, затем откат): `price_unit=коробка`, `0.5 коробки`, цена 100 →
  `sum=50`; `price_unit=шт`, `5 шт` → `sum=500`; BC-запрос только с `quantity=5` → `sum=50`.
  `createItems`/`itemsForRequests` — снимки читаются обратно без потерь.
- `npm run check` 0/0, `npm test` 303, `npm run build` OK, `php -l` чисто.

### Реализовано: точность 10 знаков (Фаза 3, часть 1)

Было: `stock_levels.QUANTITY*`, `request_items.quantity`, `nomenclature_composition.QUANTITY`, лоты — **`decimal(20,5)`**,
`UnitConversion::STORAGE_PRECISION=5`, `Decimal::SCALE=5`. Кейс «тонны → граммы по 1 г» (`factor=1e-6`) обнулялся:
`round(1e-6, 5) → 0`.

Сделано:

- **`096_quantity_precision_10.sql`**: все количественные колонки → **`DECIMAL(30,10)`** — `stock_levels`(+backup),
  `stock_reservations`, `request_items` (`quantity`,`QUANTITY_STORAGE`,`QUANTITY_SALE`,`QTY_STEP`,`QTY_MIN`),
  `nomenclature.QTY_STEP/QTY_MIN`, `nomenclature_composition.QUANTITY`, `stock_lots`, `stock_lot_reservations`,
  `stock_issue_operations`, `stock_issue_lines`, `stock_lot_movements`. Расширение scale существующие значения не меняет.
- **`App\Support\Decimal`** переписан на строковую арифметику (`SCALE=10`): больше нет integer-scaled лимита int64
  (13 целых цифр). `parse/add/sub/compare` сохранили контракт; `units()`/`fromUnits()` удалены (внешних вызовов не было).
- **`UnitConversion::STORAGE_PRECISION = 10`**; `format()` для non-finite отдаёт `0.0000000000`.
- Все `CAST(... AS DECIMAL(20,5))` в коде → `DECIMAL(30,10)` (иначе чтение снова обрезало бы микроколичества);
  `number_format(..., 5)` → `Decimal::SCALE`/`STORAGE_PRECISION`; `round(..., 5)` → `STORAGE_PRECISION`.
- **Эпсилоны**: `StockReservationService::EPSILON` и проверки `abs(delta) < 1e-5` → `1e-9`, иначе изменение на 1 г
  считалось бы «нет изменений»; `adjustLevel()` биндит каноническую строку, а не float.
- **Фронтенд**: `qty.ts STORAGE_PRECISION = 10`; `stockQuantityText` показывает до 10 знаков (1 г в тоннах = `0.000001`).

**Проверки**

- `api/tests/quantity-precision.php` — 36 проверок (parse/add/sub/compare, отказ >10 знаков и экспоненты, `1 g → 1e-6 t`,
  `1 ml → 1e-3 l`, перенос/заём разрядов).
- Локальный стенд (`crm_local`, временные данные, затем откат): `unit_storage=т`, `unit_sale=г`, `factor=1e-6`,
  `quantity_sale=1` → `quantity_storage=0.000001`; `createItems`/`itemsForRequests` читают `0.000001` без потерь.
- `qty.test.ts`: `toStorage(1, 1e-6) === 0.000001` (раньше ожидался `0`).
- Интеграционные тесты, сравнивавшие сырые строки БД, переведены на `Decimal::compare` (2 места).
- `npm run check` 0/0, `npm test` 303, `npm run build` OK, `php -l` чисто.

Осталось из «точности»: `nomenclature.SALE_TO_STORAGE_FACTOR` остаётся `DECIMAL(20,9)` (1e-6 помещается);
цены — `DECIMAL(20,2)`, их точность не менялась.

---

## 1. Краткий вывод

1. Сейчас **нет** per-номенклатурных настроек количества; `UNIT` — свободная строка, одна.
2. Минимум количества захардкожен `0.001`; единица хранения == единица продажи == `UNIT`;
   цена за `UNIT`; `request_items.quantity` == `stock_levels.QUANTITY*` единицы; сток-математика в `UNIT`.
3. Есть только **глобальная** `stock.allow_zero` (`allowZeroStock`, `stock_allow_zero`) про
   **отрицательный/нулевой остаток**, **не** про минимум заказа в корзине/заявке.
4. Рекомендуется **аддитивная** per-item модель на `nomenclature`, **каноническая единица =
   `unit_storage`**, конвертация из `unit_sale`, **`qty_step` + `qty_min`**, явная база цены
   `price_unit`, `request_items.quantity` = storage + `quantity_sale`-снимок, **BC-дефолты =
   текущее поведение**.
5. Твоё продуктовое решение `0 → спрашивать «Удалить позицию из списка?» → отмена → 1 →
   подтверждение → удалить; trash → подтверждение` (`4522e01`) **сохраняется и обобщается**:
   `1 → qty_min`, `0.001 → qty_step/qty_min`, `min=0.001/step=0.001 → per-item`. Текущий
   захардкоженный `1` на отмене заменяется `qty_min`.
6. Эта спека **не меняет** `docs/reference-requests.md`, `docs/ui.md`, `docs/list-rollout.md`
   задним числом — они обновляются **вместе с реализацией** фаз.

---

## 2. Терминология (зафиксировано)

- **`UNIT`** — текущее поле `nomenclature.UNIT`; остаётся для BC и как fallback. Единица вывода/показа.
- **Единица хранения (`unit_storage`)** — в чём `stock_levels.QUANTITY`, `QUANTITY_AVAILABLE`,
  `QUANTITY_RESERVED`, `request_items.quantity`, резервы `stock_reservations`, лоты
  (`QUANTITY*`), `nomenclature_composition.QUANTITY` хранятся и в чём считается доступность.
  Пример: `t`, `l`, `kg`. **Каноническая внутренняя единица = `unit_storage`.**
- **Единица продажи (`unit_sale`)** — в чём пользователь указывает количество в корзине/заявке.
  Пример: `g`, `ml`. Default = `unit_storage`.
- **`qty_step`** (минимальная единица продажи / шаг / гранулярность) — на сколько можно менять
  количество; значение кратно `qty_step`, в `unit_sale`. «По 1 ml» = `1`, «по 0.5 kg» = `0.5`.
- **`qty_min`** — минимальное допустимое количество позиции в заявке, в `unit_sale`. Default `0.001`.
  Отдельно от `qty_step`. (Если под «минимальной единицей продажи» понимается только шаг —
  достаточно `qty_step`, `qty_min` не использовать.)
- **`conversion_factor` / `sale_to_storage_factor`** — единиц хранения в одной единице продажи.
  `1 t = 1 000 000 g` → `1e-6`; `1 l = 1000 ml` → `1e-3`; `1 kg = 1000 g` → `1e-3`. Default `1`.
- **`quantity_sale`** — количество в `unit_sale`, как ввёл пользователь.
- **`quantity_storage`** — количество в `unit_storage` после конвертации; == `request_items.quantity`.
- **`price_unit`** — за какую единицу `nomenclature_prices.price`. Default = `unit_sale`. BC default = `UNIT`.
- **`stock.allow_zero`** — глобально разрешить **отрицательный/нулевой остаток**; **не** отменяет
  `qty_min` и **не** меняет `0 → удалить`.

---

## 3. Текущее состояние (verified)

### БД (`api/db/migrations/`, не редактировать применённые; `docs/migrations.md`)

- `nomenclature` (`014`,`024`,`030`,`035`,`046`,`047`,`048`,`082`): `SID`,`NAME`,`NAME_1C`,
  `ARTICLE`,`TYPE`,`ACTIVE`,`UNIT char(255)`,`DESCRIPTION`,`group_id`,`TRACK_LOTS`. **Больше ничего.**
### Состояние БД/кода до фаз (для исторического контекста)

- `nomenclature_composition` (`047`): `SET_SID`,`ITEM_SID`,`QUANTITY decimal(12,3) default 1` → сейчас `(30,10)`.
- `nomenclature_prices` (`033`,`034`): `name_sid`,`stock_sid`,`price_type_id`,`price decimal(20,2)`.
- `request_items` (`021`,`032`,`033`): `quantity decimal(20,5)` → сейчас `(30,10)` + снимки Фазы 2.
- `stock_levels` (`014`,`024`,`083`): `QUANTITY`,`QUANTITY_AVAILABLE`,`QUANTITY_RESERVED decimal(20,5)` → сейчас `(30,10)`;
  `CHECK QUANTITY_AVAILABLE >= 0`, `QUANTITY_RESERVED >= 0`.
- Лоты/резервы (`083`,`084`): `QUANTITY_AVAILABLE/RESERVED`, `CHECK (QUANTITY_AVAILABLE >= 0 ...)`,
  `ck_lot_reservation_positive QUANTITY > 0`, `ck_issue_positive`, `ck_issue_line_positive`,
  `stock_reservations.QUANTITY`, `stock_issues...`; `StockReservationService::EPSILON = 1e-9` (было `0.00001`).
- `request_items.quantity <= 0`: `api/src/Requests/RequestItems.php` — `if ($quantity <= 0) continue;`.
- `App\Support\Decimal` доступен.

### Backend (`api/src/`)

- `Stocks\StocksService::normalizeItemInput`, `StocksService`, `POST/PATCH /stocks/items...`,
  `PATCH /stocks/levels/{id}`, `stocks.item_types`, `TYPE`, `track_lots`; `UNIT` free-string.
- `Stocks\StockReservationService::apply(requestId, items)` + `aggregate` → `stock_level_id => quantity`
  (единица склада); `adjustLevelAtomic`, `assertAvailable`, `stock.allow_zero`, `stock_reserve_enabled`,
  лоты `StockLotService::reserve/assertAvailable`, `number_format(...,5)`, `release`.
- `Stocks\StockLotService`, `Controllers\StockLotsController` `receive/reserve/issue/reverse/convert`,
  `Decimal::parse`, `quantity > 0`.
- `Requests\RequestItems::parse`, `Requests\RequestService`, `POST /requests`, `POST /requests/{id}/edit`,
  `POST /requests/{id}/items`, `RequestDraftService`, `RequestService::quantityText(number_format(...,3))`.
- `Prices\PriceService::sum` `price * quantity`, `PricingService`, `previewRequestPrices`.
- `Repositories\SettingsRepository::allowZeroStock` `stock.allow_zero`, `stockReserveEnabled`,
  `salesEnabled`, `cartEnabled`, `module.requests`, `Controllers\AppSettingsController` `stock_allow_zero`.
- **Нет** per-item `qty_*`, `unit_*`, conversion, `price_unit`.

### Frontend (`frontend/src/`)

- `nomenclature`-edit `views/ItemEdit.svelte`, `views/ItemCard.svelte`, `views/Stocks.svelte`, `views/StockLots.svelte`.
- `lib/stores/cart.svelte.ts` `CartItem`, `setQuantityAt` `Math.max(0.001, quantity).toFixed(3)`,
  `add` `Math.max(0.001, ...)`, `decreaseAt/increaseAt` ±1, localStorage `crm.cart.*`.
- `views/Cart.svelte` `min="0.001" step="0.001"`, `step ±1`, `qty.type=number`, шаги,
  `setQuantityAt`, `stepQuantity`, `removeItem`, `trash`, `confirmClear`, **`4522e01`**:
  `removeState`, `askRemove(index, fromZero)`, `confirmRemove`, `cancelRemove` (отмена → `1` + sync input),
  `Modal «Удалить позицию из списка?»`.
- `views/RequestNew.svelte` + `lib/components/requests/ItemsPicker.svelte` `quantity`,
  `Math.max(0, Number(q ?? 0) + delta)`, `previewRequestPrices`, `returnTo`, `from=cart`.
- `views/RequestCard.svelte` редактирование `quantity`, `POST /requests/{id}/edit|items`, `quantityText`.
- `lib/cart-prices.ts` `cartItemKey`, `applyPrices`, `buildPriceUpdates`.
- `lib/format.ts`, `lib/components/ui/*`, `appSettings` `allowZeroStock` (`stock_allow_zero`), `salesEnabled`.
- UI-доки: `docs/ui.md` `#/cart`, `docs/reference-requests.md`, `docs/list-rollout.md`,
  `docs/navigation-2.0.md`, `docs/architecture.md`, `docs/testing.md`, `docs/ui.md`-корзина.

---

## 4. Модель данных (аддитивно, BC)

### `nomenclature` — аддитивная миграция `NNN_nomenclature_units_qty.sql`

```sql
ALTER TABLE nomenclature
  ADD COLUMN UNIT_STORAGE VARCHAR(50) NULL AFTER UNIT,
  ADD COLUMN UNIT_SALE    VARCHAR(50) NULL AFTER UNIT_STORAGE,
  ADD COLUMN QTY_STEP DECIMAL(30,10) NOT NULL DEFAULT 0.0010000000 AFTER UNIT_SALE,
  ADD COLUMN QTY_MIN  DECIMAL(30,10) NOT NULL DEFAULT 0.0010000000 AFTER QTY_STEP,
  ADD COLUMN SALE_TO_STORAGE_FACTOR DECIMAL(20,9) NOT NULL DEFAULT 1 AFTER QTY_MIN,
  ADD COLUMN PRICE_UNIT VARCHAR(50) NULL AFTER SALE_TO_STORAGE_FACTOR;
-- backfill
UPDATE nomenclature
  SET UNIT_STORAGE = UNIT, UNIT_SALE = UNIT
  WHERE UNIT_STORAGE IS NULL;
```

- `UNIT` **не удалять**; `UNIT_STORAGE`/`UNIT_SALE` `NULL` → fallback `UNIT`; `UNIT_STORAGE` по
  умолчанию = `UNIT`, `UNIT_SALE` = `UNIT_STORAGE`. `PRICE_UNIT` `NULL` → `UNIT_SALE`.
- per-item, общим для складов (`nomenclature`); **per-warehouse переопределения `stock_levels` —
  фаза 3**, не фаза 1.
- Рекомендуемые имена зеркалят `UNIT`, `QUANTITY`, `PRICE_UNIT`; открыт вопрос финального нейминга (§10).
- `QTY_STEP`/`QTY_MIN` в `UNIT_SALE`. BC default `0.001`; `0→удалить` **не** требует `qty_min=0`.
- `SALE_TO_STORAGE_FACTOR > 0`; конвертация `quantity_storage = quantity_sale * factor`; округление §5.

### `request_items` — аддитивно, **фаза 2** (не блокирует фазу 1)

```sql
ADD COLUMN QUANTITY_SALE DECIMAL(30,10) NULL,
ADD COLUMN UNIT_SALE VARCHAR(50) NULL,
ADD COLUMN UNIT_STORAGE VARCHAR(50) NULL,
ADD COLUMN QUANTITY_STORAGE DECIMAL(30,10) NULL,  -- == quantity
ADD COLUMN CONVERSION_FACTOR DECIMAL(20,9) NULL,
ADD COLUMN QTY_STEP DECIMAL(30,10) NULL,
ADD COLUMN QTY_MIN DECIMAL(30,10) NULL,
ADD COLUMN PRICE_UNIT VARCHAR(50) NULL;
```

### Семантика `quantity` / API / `request_items`

- **Каноническое `quantity` = `unit_storage`.** `StockReservationService::apply/aggregate`,
  `stock_levels`, лоты, `stock_reservations`, `request_items.quantity`, отчёты, история —
  **не меняются**. Текущий контракт (`quantity` == `UNIT`-единица; сегодня `unit_sale==unit_storage`)
  остаётся валидным при дефолтах.
- API `POST /requests`, `POST /requests/{id}/edit`, `POST /requests/{id}/items`, корзина → заявка:
  принимать `quantity` (=storage, как сегодня) **и** опционально `quantity_sale` + `unit_sale`;
  если передан `quantity_sale` — **сервер пересчитывает** в `unit_storage`, проверяет
  `qty_min/qty_step`, ставит `quantity`, сохраняет снимки. Внешним клиентам `quantity`-семантика не ломается.
- `GET` отдают `quantity`, `quantity_sale`, `unit_sale`, `unit_storage`, `conversion_factor`, `qty_*`.
- **Не рекомендуется** менять `quantity` на sale-unit (риск для `StockReservationService`/отчётов).

### Каталог единиц — реализовано (миграция `097`, Фаза 3)

`units(code,title,dimension,base_code,factor_to_base,precision,sort)`; seed: `шт`, `г`, `кг`, `т`, `мл`, `л`, `мм`, `см`, `м`.
`App\Stocks\UnitCatalog`: `assertCompatible()` (разные `dimension` → `422 unit_dimension_mismatch`),
`factorBetween(sale,storage) = factor_to_base(sale)/factor_to_base(storage)`, `factorToBase()`, `find()`, `all()`.
`GET /api/v2/units` (только авторизованные). `StocksService::normalizeQtyFields()`:

- несовместимость проверяется для `unit_storage`, `unit_sale`, `price_unit`, если единицы известны каталогу;
- при смене единиц и **отсутствии явного** `sale_to_storage_factor` фактор выводится из каталога
  (`г→т = 1e-6`, `мл→л = 1e-3`), при явном — он побеждает;
- неизвестные единицы (свободная строка `UNIT`, «уп.») не блокируются и используют прежний фактор/дефолт.

`nomenclature.UNIT*` остаются свободными строками — FK нет, старые данные не мигрируются.
Проверки: `api/tests/unit-catalog.php` (15), API-проверка на `crm_local`.
Открытый вопрос: UI управления каталогом пока не делали (см. план).

---

## 5. Конвертация, округление, точность, валидация

**Конвертация.** Чистый `App\Stocks\UnitConversion` + `frontend/src/lib/qty.ts`, одинаково:

```
quantity_storage = round_storage( quantity_sale * sale_to_storage_factor )
```

- Ввод/отображение в корзине/заявке, `qty_step`, `qty_min`, `price_unit`-дисплей — `unit_sale`.
- Сток, резервы, `CHECK`, лоты, `request_items.quantity`, `nomenclature_composition`, доступность — `unit_storage`.
- Сервер **не доверяет** клиенту: сам пересчитывает, применяет `qty_min/step`, пересчитывает цену;
  `StockReservationService` получает `quantity_storage` + `stock_level_id`; `aggregate()` без изменений.

**Округление/точность.** БД `DECIMAL(30,10)` (было `decimal(20,5)`). Текущее: фронт `toFixed(3)` для ввода,
`number_format(..., 10)` в `UnitConversion`, `EPSILON = 1e-9`, `Decimal::SCALE = 10`. Зафиксировать:

- `qty_step`,`qty_min`,`quantity_sale` — `unit_sale`, точность шага; `HALF_UP`.
- `quantity_sale` округляется до кратного `qty_step`, не ниже `qty_min`;
  **не кратно шагу → округлить до ближайшего кратного** (рекомендация) **или `422 qty_step`** (§10).
- `quantity_storage` округляется до точности `unit_storage` (10 знаков БД), `HALF_UP`.
- `PHP`: `App\Support\Decimal`, не `float`. `JS`: `Number` + per-item округление; финальное слово — сервер.
- Сток-проверка **всегда** `unit_storage`, с `EPSILON`, `stock.allow_zero`; `QUANTITY_AVAILABLE >= 0` остаётся.
- `min="0.001"`,`step="0.001"`,`Math.max(0.001,...)`,`toFixed(3)`,`±1` **заменяются per-item**.
- `RequestItems::parse` `quantity <= 0 → skip` → единое правило + `qty_min` (§10).

**Валидация (серверная, не только UI).**

- `qty_step > 0`, `qty_min >= 0`, `qty_min` кратен `qty_step`, `conversion_factor > 0`,
  `UNIT_*`/`PRICE_UNIT` непустые, совместимость единиц (фаза 3 `dimension`; фаза 1 — `conversion_factor`).
- `quantity_sale >= qty_min`, кратно `qty_step`, `> 0`; `quantity_storage > 0` (кроме явно отдельных 0-кейсов);
  `422`-коды: `qty_min`, `qty_step`, `unknown_unit`, `incompatible_unit`, `conversion_required`, `insufficient_stock`.
- `stock.allow_zero` — про остаток, **ортогонально** `qty_min`.
- `qty_min=0`? (§10). Рекомендация: `qty_min` default `0.001`, `0→удалить` всегда; `stock.allow_zero` не связывать.

**Комплекты `set` + `nomenclature_composition`.** Компонентные `QUANTITY` → `unit_storage` компонента;
конвертация компонентов при резерве набора; единица продажи набора — своя. Точка разворота `set` →
**проверить перед кодом**. **Лоты `track_lots`.** Количества `unit_storage`, `QUANTITY > 0`,
`QUANTITY_AVAILABLE >= 0`; конвертация до `StockLotService`; `number_format(...,5)`; lot-API
(`Decimal::parse`,`quantity > 0`) → `unit_storage`. **Проверить.**

---

## 6. Цены (база цены `price_unit`) — решить явно

Сейчас `nomenclature_prices.price` за `UNIT`, сумма `price * quantity`. При `unit_sale ≠ unit_storage`:

- `nomenclature.PRICE_UNIT` (default `unit_sale`; BC default `UNIT`); `price` за `price_unit`.
- Сумма `price * quantity_в_price_unit`. `price_unit==unit_sale` → `price * quantity_sale`;
  `price_unit==unit_storage` → `price * quantity_storage`. Отображение «за <price_unit>».
- `PricingService::sum`, `previewRequestPrices`, `PriceService::sum`, `nomenclature_composition`-суммы,
  `price_type`, `nomenclature_prices` `stock_sid`, `prices_enabled` — привести; `cartItemKey` не менять.
- `nomenclature_prices.price`-миграция **не нужна**; `PRICE_UNIT`-колонка на `nomenclature`.
- **Если не решать сейчас:** не разрешать `unit_sale != unit_storage` без явного `price_unit`;
  дефолт = текущая семантика. Не оставлять неопределённость.

---

## 7. Согласование с `0 → удалить` (`4522e01`)

`4522e01` не отменяется; цифры обобщаются. В `Cart.svelte`/`cart.svelte.ts` сейчас:
`min=0.001`,`step=0.001`,`Math.max(0.001,...).toFixed(3)`,`±1`, `0→askRemove`, `cancelRemove→1` + sync,
`trash→askRemove`, `Modal`, `role=status`, 44px, `unit`, `cartItemKey`, `previewRequestPrices`,
`60919e0/991d760/906e53f`. **План:**

- `0.001` → per-item `qty_step`/`qty_min` (default `0.001`).
- `step=0.001`→`qty_step`, `min=0.001`→`qty_min`, `Math.max(0.001,...)`→`Math.max(qty_min,...)`, `±1`→`±qty_step`.
- **`0 → удалить`**: явный `0` → модалка (как сейчас); `0<q<qty_min` → предложить `qty_min` или `422`;
  не кратно `qty_step` → округлить; **отмена → `qty_min`** (не жёсткая `1`; при `qty_min=1` совпадает
  с твоим «оставляем количество 1»); подтверждение → удалить; `trash → подтверждение` сохранить.
- `CartItem` дополнить; localStorage BC (старые записи → `1`/`0.001`/`unit`); `unit` alias `unit_sale`.
- `qty_min=0` / `stock.allow_zero` / `0→удалить` в **заявке** `RequestCard` — §10.
- `RequestNew`: `Math.max(0,...+delta)` → `qty_step/qty_min`; `RequestItems` единое `<=0`-правило.
- **`docs/ui.md`-корзина**, `docs/reference-requests.md`, `cart.test.ts`, `docs/ui.md` обновлять с реализацией.

---

## 8. Backend — что менять

1. Миграция §4 (аддитивно + backfill; не трогать применённые; `php api/bin/migrate.php`; `docs/migrations.md`).
2. `StocksService` `normalizeItemInput`, output, `POST/PATCH /stocks/items`, `PATCH /stocks/levels`,
   `track_lots`, `TYPE`, `item_types`, `stocks.item_types`; `UNIT` fallback; `allowZeroStock` не трогать.
3. `UnitConversion` (`convert`, `round`, `assertCompatible`, `toStorage`, `fromStorage`); `Decimal`.
4. `StockReservationService::apply/aggregate` ← `quantity_storage`; `stock_level_id`; `EPSILON`;
   `stock.allow_zero`; `stock_reserve_enabled`; `adjustLevelAtomic`; `release`; **без изменений формул**;
   `insufficient_stock` понятно.
5. `StockLotService`, `StockLotsController`, `StockIssue*`, `receive/reserve/issue/reverse/convert`,
   `Decimal::parse`, `QUANTITY>0`, `CHECK`, `number_format(...,5)` → `unit_storage`.
6. `RequestItems::parse`, `RequestService`, `POST /requests*`, `RequestDraftService`, `quantity_text`,
   `StockReservation`-вызов, `request_items`-снимки (фаза 2), `quantity`=storage.
7. `PricingService`, `PriceService`, `nomenclature_prices`, `price_unit`, `previewRequestPrices`,
   `nomenclature_composition`, `price_type`, `prices_enabled`, `PricingService::sum`.
8. `nomenclature_composition` → `unit_storage` компонента; `set`-разворот; **проверить**.
9. `SettingsRepository` (defaults `default.qty_*`,`default.unit_*`,`stock.*`, `units`-каталог фазы 3),
   `AppSettingsController` `stock_allow_zero`, **`stock.allow_zero` не трогать**, `sales_enabled`,`cart_enabled`,`module.*`.
10. `RequestService::quantityText`, история/`audit`, экспорт/отчёты `number_format`, `unit_*` в выводе.
11. `php -l`, конвенции репо, **не трогать `k`-данные**, `docs/architecture.md`, API-доки.

---

## 9. Frontend — что менять

1. **Карточка `ItemEdit.svelte` + `ItemCard.svelte` + `Stocks.svelte`/`StockLots.svelte`:**
   секция «Единицы и количество»: `UNIT`, `UNIT_STORAGE`, `UNIT_SALE`, `QTY_STEP`, `QTY_MIN`,
   `SALE_TO_STORAGE_FACTOR`, `PRICE_UNIT`; валидация; defaults; read-only в `ItemCard`; остаток
   `unit_storage` + «≈ unit_sale»; Ант-дизайн `docs/ui.md`, `Icon`, `Button`, `Input`, `Select`, `Modal`,
   `a11y`, i18n ru; `POST/PATCH /stocks/items`, `GET /stocks`.
2. **Единый `QuantityInput.svelte` + `lib/qty.ts`** (`step/min/roundToStep/convert/format/isValid`);
   переиспользовать в **Cart**, **RequestNew+ItemsPicker**, **RequestCard**; **`4522e01`**-модалки сохранить.
3. **`cart.svelte.ts`/`Cart.svelte`** §7; `cartItemKey`,`cartPrices`,`previewRequestPrices`, totals+единица,
   `role=status`,`aria-live`,44px, `trash`+confirm, `Modal`, localStorage BC.
4. **`RequestNew`/`ItemsPicker`**: `qty_*`,`unit_sale`, серверная проверка, `available`, `stock.allow_zero`,
   `returnTo`,`from=cart`, **`docs/reference-requests.md`**-контракты, `router`, back-стек.
5. **`RequestCard`**: редактирование `quantity` + `unit_sale`, `qty_*`, конвертация, резерв, `POST /requests/{id}/edit|items`,
   `quantityText`+`unit_*`, история/комментарии, `0→удалить` в заявке? (§10), `docs/reference-requests.md`.
6. `appSettings.allowZeroStock`, `salesEnabled`, `cartEnabled`; `format`; `docs/ui.md`,`docs/list-rollout.md`.
7. `npm run check && npm test && npm run build`; `vitest` store/`qty`; e2e/`e2e-mobile`; `docs`.

---

## 10. Контрактные вопросы (нужны решения; есть рекомендации)

1. `qty_step` vs `qty_min`: «минимальная единица продажи» = шаг/неделимость или минимум заказа? (рекомендация: отдельные поля).
2. Defaults `qty_step`/`qty_min`: `0.001` BC / `1` / per-item; `qty_min>=qty_step`, кратность `qty_min→qty_step`.
3. Отмена `0→удалить`: `qty_min` / `1` / предыдущее. (твой `4522e01` = `1`; рекомендация `qty_min`, при `qty_min=1` совпадает).
4. `0` в позиции: `0→удалить` всегда или `qty_min=0`/`stock.allow_zero` допускает `0`; `0→удалить` в **заявке** `RequestCard`?
5. База цены `price_unit`: `unit_sale` (рекомендация) / `unit_storage` / отдельное поле.
6. `quantity` в API/`request_items`: `unit_storage` (рекомендация, BC) + `quantity_sale`, или `unit_sale`?
7. Округление не-кратного `qty_step`: округлить до кратного (рекомендация) или `422`; `HALF_UP`.
8. Конвертация: MVP `conversion_factor`, или сразу `units`-каталог + `dimension`. Совместимость единиц.
9. `stock.allow_zero` ортогонально `qty_min`?
10. Комплекты `set`, `nomenclature_composition`, лоты `track_lots`, per-warehouse `stock_levels`, `price_unit`-конвертация, `UNIT`-fallback/alias, формат отображения, i18n, feature-flag/rollout, финальный нейминг.

---

## 11. Поэтапный план

- **Фаза 0 — согласование.** Ответы §10 + нейминг; фиксация `0→удалить→отмена→qty_min`, базы цены,
  `quantity`-семантики; `4522e01` как superset; **эта спека → `PROPOSED`→`ACCEPTED`**.
- **Фаза 1 (MVP, минимально ломающая).** Аддитивная миграция `nomenclature`+backfill; backend хранит/отдаёт
  поля, `UnitConversion`, `qty_*`, `unit_*`, sale→storage, `price_unit`(default=текущая); `request_items.quantity`=storage;
  frontend `ItemEdit`/`ItemCard`, `QuantityInput`+`qty.ts`, Cart per-item + `0→удалить→qty_min`, `RequestNew/ItemsPicker`, `RequestCard`;
  defaults = текущее поведение (`UNIT` both, step/min `0.001`, factor `1`, `price_unit=UNIT`) → **старые данные/клиенты не ломаются**;
  тонны→граммы / литры→мл-по-1 работают через `unit_storage`,`unit_sale`,`factor`. `check+test+build`, `php -l`, `migrate`, `cart.test.ts`, `docs`.
- **Фаза 2 — реализована (2026-12-02).** `request_items`-снимки (`095`), `quantity_sale`-input, `PriceQuantity`/`PriceService`,
  `RequestCard`, `Cart`/`RequestNew`/`ItemsPicker`, `price-unit-quantity.php`, `cart-request.test.ts`. Не входит: `422`-коды
  сверх существующих, e2e-сценарий.
- **Фаза 3 — начата (2026-12-02): точность.** `DECIMAL(30,10)`, `Decimal` на строковой арифметике, `STORAGE_PRECISION=10`,
  эпсилоны `1e-9`, `quantity-precision.php`. Остальное (каталог `units`, `default.*`, per-warehouse `stock_levels`,
  конвертация комплектов, лоты, ре-миграция) — не начато.
- **Фаза 4.** `QuantityInput`-доки, `docs/reference-requests.md`, `docs/ui.md`, `docs/architecture.md`, `docs/list-rollout.md`,
  `AGENTS.md`, a11y/e2e, feature-flag, rollback, `design-review`.

---

## 12. Тесты

- **Unit `qty.ts`:** `roundToStep`, `HALF_UP`, `min`, `convert` `t↔g`,`l↔ml`,`kg↔g`, BC defaults.
- **Unit PHP `UnitConversion` + `Decimal`:** `1 t→1e6 g`, `1 l→1000 ml`, некратное, `factor>0`, совместимость, `EPSILON`.
- **Store `cart.test.ts`:** per-item `step/min`, `0→ask`, отмена→`qty_min`, `0.001`-defaults BC, localStorage-старые, `±step`.
- **API (php vitest-analog / `php -l` + integration):** `StocksService` in/out, `RequestItems`, `POST /requests*`,
  `StockReservationService`, `StockLotService`, `PricingService`, `422`-коды, `stock.allow_zero`, `set`, `track_lots`.
- **Component:** `ItemEdit`, `ItemCard`, `Cart`, `RequestNew`, `ItemsPicker`, `RequestCard`, `QuantityInput`, модалки, `a11y`,44px.
- **e2e/`e2e-mobile`:** корзина→заявка→изменение→резерв; `CRM_E2E_MOBILE=1`. `npm run check && npm test && npm run build`, `php -l`, `php api/bin/migrate.php`.

---

## 13. Не реализовано / проверить перед кодом

- `set`-разворот комплектов → `StockReservationService::apply`, `nomenclature_composition`-конвертация.
- `StockLotService`, `StockLotsController`, `StockIssue`, `receive/convert`, `price_*` в `nomenclature_composition`, `set`.
- Потребители `request_items.quantity`, `PriceService::sum`, отчёты/`MyReports`/экспорт/`ReportService`, история/`audit`, `RequestDraftService`, `ItemsPicker`, `RequestCard`-revisions, `RequestService::quantityText`.
- `nomenclature.UNIT` везде (fallback), `UNIT`-свободная строка, `char(255)`, `nullable`.
- Предыдущие рекомендации были помечены «проверить»; в фазе 1 нужно `grep`, `php -l`, `npm run check`, тесты.
- Текущий стенд и коммиты (`4522e01`, `60919e0`, `991d760`, `906e53f`, `25cf025`) **не затронуты**; эта спека — только документ.
