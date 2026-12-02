<?php

declare(strict_types=1);

require __DIR__ . '/../src/autoload.php';

use App\Http\HttpException;
use App\Stocks\UnitCatalog;

/**
 * Каталог единиц без БД (docs/quantity-units-spec.md §4, шаг 1 плана).
 */

$failures = 0;

function check(bool $ok, string $label): void
{
    global $failures;

    if ($ok) {
        echo "ok   {$label}\n";

        return;
    }

    $failures++;
    echo "FAIL {$label}\n";
}

/** @return list<array<string, mixed>> */
function seedRows(): array
{
    return [
        ['code' => 'шт', 'title' => 'штука', 'dimension' => 'piece', 'base_code' => 'шт', 'factor_to_base' => '1.0000000000', 'precision' => 0, 'sort' => 10],
        ['code' => 'г', 'title' => 'грамм', 'dimension' => 'mass', 'base_code' => 'г', 'factor_to_base' => '1.0000000000', 'precision' => 3, 'sort' => 20],
        ['code' => 'кг', 'title' => 'килограмм', 'dimension' => 'mass', 'base_code' => 'г', 'factor_to_base' => '1000.0000000000', 'precision' => 3, 'sort' => 30],
        ['code' => 'т', 'title' => 'тонна', 'dimension' => 'mass', 'base_code' => 'г', 'factor_to_base' => '1000000.0000000000', 'precision' => 3, 'sort' => 40],
        ['code' => 'мл', 'title' => 'миллилитр', 'dimension' => 'volume', 'base_code' => 'мл', 'factor_to_base' => '1.0000000000', 'precision' => 3, 'sort' => 50],
        ['code' => 'л', 'title' => 'литр', 'dimension' => 'volume', 'base_code' => 'мл', 'factor_to_base' => '1000.0000000000', 'precision' => 3, 'sort' => 60],
        ['code' => 'см', 'title' => 'сантиметр', 'dimension' => 'length', 'base_code' => 'мм', 'factor_to_base' => '10.0000000000', 'precision' => 3, 'sort' => 70],
        ['code' => 'мм', 'title' => 'миллиметр', 'dimension' => 'length', 'base_code' => 'мм', 'factor_to_base' => '1.0000000000', 'precision' => 3, 'sort' => 80],
    ];
}

$catalog = new UnitCatalog(null, seedRows());

check(count($catalog->all()) === 8, 'all returns seeded units');
check($catalog->factorToBase('кг') === 1000.0, 'factor to base for кг');
check($catalog->factorToBase(' нет ') === null, 'unknown unit has no base factor');
check($catalog->find('Г')['dimension'] === 'mass', 'lookup is case-insensitive');

check(abs($catalog->factorBetween('г', 'т') - 1e-6) < 1e-15, 'gram per tonne factor is 1e-6');
check($catalog->factorBetween('т', 'г') === 1000000.0, 'tonne per gram factor is 1e6');
check($catalog->factorBetween('мл', 'л') === 0.001, 'ml per litre factor is 1e-3');
check($catalog->factorBetween('см', 'мм') === 10.0, 'cm per mm factor is 10');
check($catalog->factorBetween('шт', 'г') !== null, 'factorBetween ignores dimension (assertCompatible does that)');
check($catalog->factorBetween('уп.', 'шт') === null, 'unknown unit falls back to explicit factor');

$catalog->assertCompatible('т', 'г', 'г');
check(true, 'compatible mass units pass');

$catalog->assertCompatible('шт', 'уп.');
check(true, 'unknown units are not validated');

$catalog->assertCompatible('');
check(true, 'empty unit is not validated');

try {
    $catalog->assertCompatible('шт', 'г');
    check(false, 'incompatible dimensions are rejected');
} catch (HttpException $e) {
    check($e->status === 422 && $e->errorCode === 'unit_dimension_mismatch', 'incompatible dimensions -> 422 unit_dimension_mismatch');
}

try {
    $catalog->assertCompatible('м', 'л', 'кг');
    check(false, 'three incompatible dimensions are rejected');
} catch (HttpException) {
    check(true, 'three incompatible dimensions are rejected');
}

echo $failures === 0 ? "\nunit-catalog: ok\n" : "\nunit-catalog: {$failures} failure(s)\n";
exit($failures === 0 ? 0 : 1);
