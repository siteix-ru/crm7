-- 094: настройки количества и единиц для номенклатуры.
-- Аддитивно. UNIT остаётся (fallback + BC). См. docs/quantity-units-spec.md.
--
--   UNIT_STORAGE           — единица хранения (stock_levels.QUANTITY*), NULL -> UNIT
--   UNIT_SALE              — единица продажи (корзина/заявка), NULL -> UNIT_STORAGE/UNIT
--   QTY_STEP               — шаг/минимальная единица продажи, в UNIT_SALE, default 0.001
--   QTY_MIN                — минимум заказа, в UNIT_SALE, default 0.001
--   SALE_TO_STORAGE_FACTOR — единиц хранения в одной единице продажи, default 1
--   PRICE_UNIT             — за какую единицу цена, NULL -> UNIT_SALE

ALTER TABLE `nomenclature`
    ADD COLUMN `UNIT_STORAGE` VARCHAR(50) NULL DEFAULT NULL AFTER `UNIT`,
    ADD COLUMN `UNIT_SALE` VARCHAR(50) NULL DEFAULT NULL AFTER `UNIT_STORAGE`,
    ADD COLUMN `QTY_STEP` DECIMAL(20,5) NOT NULL DEFAULT 0.00100 AFTER `UNIT_SALE`,
    ADD COLUMN `QTY_MIN` DECIMAL(20,5) NOT NULL DEFAULT 0.00100 AFTER `QTY_STEP`,
    ADD COLUMN `SALE_TO_STORAGE_FACTOR` DECIMAL(20,9) NOT NULL DEFAULT 1.000000000 AFTER `QTY_MIN`,
    ADD COLUMN `PRICE_UNIT` VARCHAR(50) NULL DEFAULT NULL AFTER `SALE_TO_STORAGE_FACTOR`;

UPDATE `nomenclature`
SET `UNIT_STORAGE` = `UNIT`, `UNIT_SALE` = `UNIT`
WHERE `UNIT_STORAGE` IS NULL;
