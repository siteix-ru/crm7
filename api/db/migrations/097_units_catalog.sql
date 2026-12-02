-- 097: каталог единиц измерения (docs/quantity-units-spec.md §4, Фаза 3).
--
-- Не FK: nomenclature.UNIT*/UNIT_SALE/PRICE_UNIT — свободные строки, старые данные
-- не ломаем. Каталог используется только для проверки совместимости dimension
-- и автоматического вывода sale_to_storage_factor, если фактор не задан вручную.
--
-- base_code/factor_to_base: сколько базовых единиц в одной единице кода.
--   factor(sale→storage) = factor_to_base(sale) / factor_to_base(storage)
--   г→т: 1 / 1e6 = 1e-6; мл→л: 1 / 1000 = 1e-3.

CREATE TABLE IF NOT EXISTS `units` (
  `code` varchar(50) NOT NULL,
  `title` varchar(100) NOT NULL,
  `dimension` varchar(50) NOT NULL,
  `base_code` varchar(50) NULL DEFAULT NULL,
  `factor_to_base` DECIMAL(30,10) NOT NULL DEFAULT 1.0000000000,
  `precision` tinyint unsigned NOT NULL DEFAULT 3,
  `sort` int NOT NULL DEFAULT 0,
  PRIMARY KEY (`code`),
  KEY `idx_units_dimension` (`dimension`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT INTO `units` (`code`, `title`, `dimension`, `base_code`, `factor_to_base`, `precision`, `sort`) VALUES
  ('шт', 'штука', 'piece', 'шт', 1, 0, 10),
  ('г', 'грамм', 'mass', 'г', 1, 3, 20),
  ('кг', 'килограмм', 'mass', 'г', 1000, 3, 30),
  ('т', 'тонна', 'mass', 'г', 1000000, 3, 40),
  ('мл', 'миллилитр', 'volume', 'мл', 1, 3, 50),
  ('л', 'литр', 'volume', 'мл', 1000, 3, 60),
  ('мм', 'миллиметр', 'length', 'мм', 1, 3, 70),
  ('см', 'сантиметр', 'length', 'мм', 10, 3, 80),
  ('м', 'метр', 'length', 'мм', 1000, 3, 90)
ON DUPLICATE KEY UPDATE
  `title` = VALUES(`title`),
  `dimension` = VALUES(`dimension`),
  `base_code` = VALUES(`base_code`),
  `factor_to_base` = VALUES(`factor_to_base`),
  `precision` = VALUES(`precision`),
  `sort` = VALUES(`sort`);
