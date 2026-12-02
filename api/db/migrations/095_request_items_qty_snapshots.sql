-- 095: снимки единиц/количества и базы цены в позициях заявки (Фаза 2).
-- Аддитивно. См. docs/quantity-units-spec.md §4 «request_items».
--
--   QUANTITY_STORAGE  — количество в единице хранения (== quantity), снимок на момент заявки
--   QUANTITY_SALE     — количество в единице продажи (как ввёл пользователь)
--   UNIT_STORAGE      — единица хранения на момент заявки, NULL -> unit
--   UNIT_SALE         — единица продажи на момент заявки, NULL -> unit_storage
--   CONVERSION_FACTOR — единиц хранения в одной единице продажи
--   QTY_STEP          — шаг количества в единице продажи
--   QTY_MIN           — минимум заказа в единице продажи
--   PRICE_UNIT        — за какую единицу сохранена price, NULL -> unit_sale
--
-- `quantity`/`unit` остаются (BC) и продолжают означать единицу хранения.

ALTER TABLE `request_items`
    ADD COLUMN `QUANTITY_STORAGE` DECIMAL(20,5) NULL DEFAULT NULL AFTER `quantity`,
    ADD COLUMN `QUANTITY_SALE` DECIMAL(20,5) NULL DEFAULT NULL AFTER `QUANTITY_STORAGE`,
    ADD COLUMN `UNIT_STORAGE` VARCHAR(50) NULL DEFAULT NULL AFTER `unit`,
    ADD COLUMN `UNIT_SALE` VARCHAR(50) NULL DEFAULT NULL AFTER `UNIT_STORAGE`,
    ADD COLUMN `CONVERSION_FACTOR` DECIMAL(20,9) NULL DEFAULT NULL AFTER `QUANTITY_SALE`,
    ADD COLUMN `QTY_STEP` DECIMAL(20,5) NULL DEFAULT NULL AFTER `CONVERSION_FACTOR`,
    ADD COLUMN `QTY_MIN` DECIMAL(20,5) NULL DEFAULT NULL AFTER `QTY_STEP`,
    ADD COLUMN `PRICE_UNIT` VARCHAR(50) NULL DEFAULT NULL AFTER `price_type_id`;

-- Backfill: старые строки жили в единице хранения == единице продажи, фактор 1.
-- QTY_STEP/QTY_MIN/PRICE_UNIT намеренно остаются NULL — читаются как дефолты.
UPDATE `request_items`
SET `QUANTITY_STORAGE` = `quantity`,
    `QUANTITY_SALE` = `quantity`,
    `UNIT_STORAGE` = NULLIF(`unit`, ''),
    `UNIT_SALE` = NULLIF(`unit`, ''),
    `CONVERSION_FACTOR` = 1.000000000
WHERE `QUANTITY_STORAGE` IS NULL;
