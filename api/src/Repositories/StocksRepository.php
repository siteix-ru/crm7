<?php

declare(strict_types=1);

namespace App\Repositories;

use App\Core\Database;
use PDOStatement;

final class StocksRepository
{
    /**
     * Читает настройки единиц/количества номенклатуры.
     * Если поле пустое — берет дефолт из конфига CRM_DEFAULT_* (через getenv),
     * иначе — из базы данных.
     *
     * @param array{unit_storage?: string, unit_sale?: string, qty_step?: float, qty_min?: float, sale_to_storage_factor?: float, price_unit?: string, unit?: string} $row
     * @return array{unit_storage: string, unit_sale: string, qty_step: float, qty_min: float, sale_to_storage_factor: float, price_unit: ?string, unit: string}
     */
    private static function qtyDefaults(?array $row): array
    {
        $unit = trim((string) ($row['unit'] ?? ''));
        $unitStorage = trim((string) ($row['unit_storage'] ?? ''));
        $unitSale = trim((string) ($row['unit_sale'] ?? ''));
        $priceUnit = isset($row['price_unit']) && trim((string) $row['price_unit']) !== '' ? trim((string) $row['price_unit']) : null;

        // Глобальные дефолты из config (.env) — если переменные окружения заданы
        $defaultUnitSale = getenv('CRM_DEFAULT_UNIT_SALE') ?: 'шт';
        $defaultUnitStorage = getenv('CRM_DEFAULT_UNIT_STORAGE') ?: 'шт';
        $defaultQtyStep = (float) (getenv('CRM_DEFAULT_QTY_STEP') ?: '0.001');
        $defaultQtyMin = (float) (getenv('CRM_DEFAULT_QTY_MIN') ?: '0.001');
        $defaultPriceUnit = getenv('CRM_DEFAULT_PRICE_UNIT') ?: 'шт';

        // unit_storage: если пустое — из unit или из глобального дефолта
        if ($unitStorage === '') {
            $unitStorage = $unit !== '' ? $unit : $defaultUnitStorage;
        }
        // unit_sale: если пустое — из unit_storage или из глобального дефолта
        if ($unitSale === '') {
            $unitSale = $unitStorage !== '' ? $unitStorage : $defaultUnitSale;
        }

        $step = isset($row['qty_step']) && is_numeric($row['qty_step']) && (float) $row['qty_step'] > 0
            ? (float) $row['qty_step'] : $defaultQtyStep;
        $min = isset($row['qty_min']) && is_numeric($row['qty_min']) && (float) $row['qty_min'] > 0
            ? (float) $row['qty_min'] : $defaultQtyMin;

        $factor = isset($row['sale_to_storage_factor']) && is_numeric($row['sale_to_storage_factor']) && (float) $row['sale_to_storage_factor'] > 0
            ? (float) $row['sale_to_storage_factor'] : \App\Stocks\UnitConversion::DEFAULT_FACTOR;

        $result = [
            'unit' => $unit,
            'unit_storage' => $unitStorage,
            'unit_sale' => $unitSale,
            'qty_step' => $step,
            'qty_min' => $min,
            'sale_to_storage_factor' => $factor,
            'price_unit' => $priceUnit,
        ];

        // Добавляем price_unit в результат, если его нет
        if (!isset($result['price_unit']) || $result['price_unit'] === null) {
            $result['price_unit'] = $defaultPriceUnit;
        }

        return $result;
    }