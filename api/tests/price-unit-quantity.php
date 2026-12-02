<?php

declare(strict_types=1);

require __DIR__ . '/../src/autoload.php';

use App\Prices\PriceQuantity;

/**
 * Standalone guard for the price basis (docs/quantity-units-spec.md §6, Фаза 2):
 * сумма позиции считается по количеству в `price_unit`, а не всегда по `quantity`.
 */

$failures = [];
function check(bool $ok, string $name, array &$failures): void
{
    echo ($ok ? 'ok   ' : 'FAIL ') . $name . "\n";
    if (!$ok) {
        $failures[] = $name;
    }
}

function same(float $expected, float $actual): bool
{
    return abs($expected - $actual) < 0.00001;
}

// 1. BC: снимков нет — цена за `quantity` (единица хранения).
check(
    same(5.0, PriceQuantity::quantityForPrice(['quantity' => 5])),
    'BC без снимков: quantity',
    $failures
);

// 2. BC: старые строки после миграции 095 (quantity_sale == quantity, price_unit NULL).
check(
    same(5.0, PriceQuantity::quantityForPrice([
        'quantity' => 5,
        'quantity_storage' => 5,
        'quantity_sale' => 5,
        'unit_storage' => 'шт',
        'unit_sale' => 'шт',
        'price_unit' => null,
    ])),
    'BC после backfill: quantity_sale == quantity',
    $failures
);

// 3. Цена за единицу продажи: 0.5 л хранится, продаётся 500 мл.
$litres = [
    'quantity' => 0.5,
    'quantity_storage' => 0.5,
    'quantity_sale' => 500,
    'unit_storage' => 'л',
    'unit_sale' => 'мл',
    'conversion_factor' => 0.001,
    'price_unit' => 'мл',
    'price' => 0.02,
];
check(same(500.0, PriceQuantity::quantityForPrice($litres)), 'price_unit=unit_sale: quantity_sale', $failures);
check(same(10.0, (float) PriceQuantity::sum($litres)), 'сумма по единице продажи: 0.02 * 500', $failures);

// 4. Цена за единицу хранения.
$storagePriced = $litres;
$storagePriced['price_unit'] = 'л';
$storagePriced['price'] = 120.0;
check(same(0.5, PriceQuantity::quantityForPrice($storagePriced)), 'price_unit=unit_storage: quantity_storage', $failures);
check(same(60.0, (float) PriceQuantity::sum($storagePriced)), 'сумма по единице хранения: 120 * 0.5', $failures);

// 5. Неизвестная единица цены (переименовали единицу) — трактуем как единицу продажи.
$unknown = $litres;
$unknown['price_unit'] = 'гallon';
check(same(500.0, PriceQuantity::quantityForPrice($unknown)), 'неизвестный price_unit -> quantity_sale', $failures);

// 6. Снимок количества продажи отсутствует — падаем на storage, а не на 0.
check(
    same(2.0, PriceQuantity::quantityForPrice([
        'quantity' => 2,
        'quantity_sale' => null,
        'unit_storage' => 'кг',
        'unit_sale' => 'г',
        'price_unit' => 'г',
    ])),
    'quantity_sale=null -> quantity_storage',
    $failures
);

// 7. Нет цены — суммы нет.
check(PriceQuantity::sum(['quantity' => 3, 'price' => null]) === null, 'price=null -> sum=null', $failures);

// 8. Некорректные числа не роняют расчёт.
check(
    same(0.0, PriceQuantity::quantityForPrice(['quantity' => 'abc', 'quantity_sale' => 'x', 'price_unit' => 'мл'])),
    'нечисловое количество -> 0',
    $failures
);

// 9. Фактор не участвует в сумме: количество уже приведено к единице цены.
check(
    same(1000.0, PriceQuantity::quantityForPrice([
        'quantity' => 1,
        'quantity_storage' => 1,
        'quantity_sale' => 1000,
        'unit_storage' => 'кг',
        'unit_sale' => 'г',
        'conversion_factor' => 0.001,
        'price_unit' => 'г',
    ])),
    'фактор не применяется повторно',
    $failures
);

if ($failures !== []) {
    fwrite(STDERR, "\nFAILED: " . implode(', ', $failures) . "\n");
    exit(1);
}

echo "\nprice-unit-quantity: ok\n";
