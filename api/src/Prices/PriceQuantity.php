<?php

declare(strict_types=1);

namespace App\Prices;

/**
 * Количество, к которому применяется цена позиции.
 *
 * `nomenclature_prices.price` задана за `price_unit` (docs/quantity-units-spec.md §6).
 * Позиция несёт снимки `quantity_sale`/`unit_sale`/`unit_storage`/`price_unit`
 * (`request_items`, миграция 095). Сумма = `price * quantity_в_price_unit`:
 *
 *   price_unit == unit_sale    -> quantity_sale
 *   price_unit == unit_storage -> quantity_storage
 *   price_unit пуст (BC)       -> quantity_sale, если он есть, иначе quantity
 *
 * Старые строки без снимков и клиенты, присылающие только `quantity`
 * (единица хранения), сохраняют прежнюю семантику: price * quantity.
 */
final class PriceQuantity
{
    /**
     * @param array<string, mixed> $item
     */
    public static function quantityForPrice(array $item): float
    {
        $quantityStorage = self::number($item['quantity_storage'] ?? $item['quantity'] ?? 0);
        $quantitySale = array_key_exists('quantity_sale', $item) && $item['quantity_sale'] !== null
            ? self::number($item['quantity_sale'])
            : null;

        $unitStorage = self::unit($item['unit_storage'] ?? $item['unit'] ?? '');
        $unitSale = self::unit($item['unit_sale'] ?? '');
        $priceUnit = self::unit($item['price_unit'] ?? '');

        if ($quantitySale === null) {
            return $quantityStorage;
        }

        if ($priceUnit === '') {
            // BC: база цены не задана — цена за единицу продажи (как UNIT раньше).
            return $quantitySale;
        }

        if ($unitSale !== '' && $priceUnit === $unitSale) {
            return $quantitySale;
        }

        if ($unitStorage !== '' && $priceUnit === $unitStorage) {
            return $quantityStorage;
        }

        // Неизвестная единица цены (например, единицу переименовали): показываем
        // сумму в единице продажи — так же, как по умолчанию трактуется price_unit.
        return $quantitySale;
    }

    /**
     * Сумма позиции; null, если цены нет.
     *
     * @param array<string, mixed> $item
     */
    public static function sum(array $item): ?float
    {
        $price = $item['price'] ?? null;

        if ($price === null || !is_numeric($price)) {
            return null;
        }

        return round((float) $price * self::quantityForPrice($item), 2);
    }

    private static function number(mixed $raw): float
    {
        if (!is_numeric($raw)) {
            return 0.0;
        }

        $value = (float) $raw;

        return is_finite($value) ? $value : 0.0;
    }

    private static function unit(mixed $raw): string
    {
        return is_string($raw) ? trim($raw) : '';
    }
}
