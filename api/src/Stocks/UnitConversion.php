<?php

declare(strict_types=1);

namespace App\Stocks;

/**
 * Единица хранения ↔ единица продажи для количества.
 *
 * Каноническая внутренняя единица = unit_storage. См. docs/quantity-units-spec.md.
 *
 * Примечание: App\Support\Decimal — целочисленный, 5 знаков, без multiply/divide/round
 * и не принимает >5 знаков/экспоненту; здесь для фактора/конвертации используется
 * float + PHP_ROUND_HALF_UP + финальное округление до 5 знаков БД. Остаток-сток
 * остаётся на Decimal отдельно; финальное слово по доступности — сервер/резерв.
 */
final class UnitConversion
{
    /** Текущий захардкоженный минимум количества (BC-дефолт). */
    public const DEFAULT_QTY_STEP = 0.001;

    public const DEFAULT_QTY_MIN = 0.001;

    public const DEFAULT_FACTOR = 1.0;

    /** Точность количества в БД (DECIMAL(30,10)); совпадает с Decimal::SCALE. */
    public const STORAGE_PRECISION = 10;

    public const STORAGE_EPSILON = 0.00001;

    /** Фактор: > 0, нечисловое/пустое → 1. */
    public static function factor(mixed $raw): float
    {
        if (!is_numeric($raw)) {
            return self::DEFAULT_FACTOR;
        }

        $value = (float) $raw;

        if (!is_finite($value) || $value <= 0.0) {
            return self::DEFAULT_FACTOR;
        }

        return $value;
    }

    /** Шаг/минимум: > 0, нечисловое/пустое → дефолт. */
    public static function positive(mixed $raw, float $default): float
    {
        if (!is_numeric($raw)) {
            return $default;
        }

        $value = (float) $raw;

        if (!is_finite($value) || $value <= 0.0) {
            return $default;
        }

        return $value;
    }

    /** Единиц хранения на 1 единицу продажи; умножение + округление до 5 знаков. */
    public static function toStorage(float $quantitySale, mixed $factor): string
    {
        return self::format(round($quantitySale * self::factor($factor), self::STORAGE_PRECISION, PHP_ROUND_HALF_UP));
    }

    /** Из единицы хранения в единицу продажи; деление + округление до 5 знаков. */
    public static function fromStorage(float $quantityStorage, mixed $factor): string
    {
        return self::format(round($quantityStorage / self::factor($factor), self::STORAGE_PRECISION, PHP_ROUND_HALF_UP));
    }

    /** Округление до кратного шага, не ниже минимума; HALF_UP; 5 знаков. */
    public static function roundToStep(float $quantity, mixed $step, mixed $min): string
    {
        $s = self::positive($step, self::DEFAULT_QTY_STEP);
        $m = self::positive($min, self::DEFAULT_QTY_MIN);

        $rounded = round($quantity / $s, 0, PHP_ROUND_HALF_UP) * $s;

        if ($rounded < $m) {
            $rounded = $m;
        }

        return self::format(round($rounded, self::STORAGE_PRECISION, PHP_ROUND_HALF_UP));
    }

    /** Округление до точности БД. */
    public static function roundStorage(float $value): string
    {
        return self::format(round($value, self::STORAGE_PRECISION, PHP_ROUND_HALF_UP));
    }

    /** Кратно ли значение шагу (с допуском). */
    public static function isMultipleOfStep(float $quantity, mixed $step): bool
    {
        $s = self::positive($step, self::DEFAULT_QTY_STEP);

        if ($s <= 0.0) {
            return true;
        }

        $scaled = $quantity / $s;

        return abs($scaled - round($scaled)) < 1e-6;
    }

    /** Каноничная строка с STORAGE_PRECISION знаками. */
    public static function format(float $value): string
    {
        if (!is_finite($value)) {
            $value = 0.0;
        }

        return number_format($value, self::STORAGE_PRECISION, '.', '');
    }
}
