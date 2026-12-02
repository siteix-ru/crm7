<?php

declare(strict_types=1);

require __DIR__ . '/../src/autoload.php';

use App\Stocks\UnitConversion;
use App\Support\Decimal;

/**
 * Точность количества 10 знаков (docs/quantity-units-spec.md, Фаза 3).
 * Без БД: Decimal (строковая арифметика) и UnitConversion (тонны -> граммы).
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

function throws(callable $fn): bool
{
    try {
        $fn();
    } catch (\InvalidArgumentException) {
        return true;
    }

    return false;
}

check(Decimal::SCALE === 10, 'scale is 10');
check(UnitConversion::STORAGE_PRECISION === 10, 'UnitConversion precision is 10');

// parse: канонический вид
check(Decimal::parse('1.5') === '1.5000000000', 'parse pads to 10');
check(Decimal::parse('0.000001') === '0.0000010000', 'parse keeps micro value');
check(Decimal::parse('-0.000001') === '-0.0000010000', 'parse keeps negative micro');
check(Decimal::parse('00012.3') === '12.3000000000', 'parse strips leading zeros');
check(Decimal::parse('0') === '0.0000000000', 'parse zero');
check(Decimal::parse('-0') === '0.0000000000', 'parse negative zero is zero');
check(Decimal::parse(7) === '7.0000000000', 'parse int');
check(Decimal::parse('999999999999999999.9999999999') === '999999999999999999.9999999999', 'parse max integer digits');

// parse: мусор
check(throws(static fn () => Decimal::parse('')), 'reject empty');
check(throws(static fn () => Decimal::parse('1,5')), 'reject comma');
check(throws(static fn () => Decimal::parse('1e-6')), 'reject exponent');
check(throws(static fn () => Decimal::parse('1.12345678901')), 'reject 11 decimals');
check(throws(static fn () => Decimal::parse('abc')), 'reject letters');
check(throws(static fn () => Decimal::parse(1.5)), 'reject float');
check(throws(static fn () => Decimal::parse('1000000000000000000')), 'reject >18 integer digits');

// add / sub
check(Decimal::add('0.000001', '0.000002') === '0.0000030000', 'add micro values');
check(Decimal::add('0.9999999999', '0.0000000001') === '1.0000000000', 'add carries');
check(Decimal::add('1.5', '0.0000000001') === '1.5000000001', 'add keeps 10th digit');
check(Decimal::sub('1.5', '1.5') === '0.0000000000', 'sub to zero');
check(Decimal::sub('1', '1.000001') === '-0.0000010000', 'sub negative micro');
check(Decimal::sub('0.000001', '1') === '-0.9999990000', 'sub borrow across scale');
check(Decimal::sub('-1', '-0.000001') === '-0.9999990000', 'sub negatives');

// compare
check(Decimal::compare('1.5', '1.5000000000') === 0, 'compare equal across scales');
check(Decimal::compare('0.000001', '0.0000000000') > 0, 'compare micro > 0');
check(Decimal::compare('-0.000001', '0.0000000000') < 0, 'compare negative < 0');
check(Decimal::compare('-2', '-1') < 0, 'compare negatives');
check(Decimal::compare('999999999999999999', '999999999999999998') > 0, 'compare big integers');

// UnitConversion: тонны -> граммы (factor 1e-6)
check(UnitConversion::toStorage(1.0, 1e-6) === '0.0000010000', '1 g in tonnes');
check(UnitConversion::toStorage(500.0, 1e-6) === '0.0005000000', '500 g in tonnes');
check(UnitConversion::fromStorage(0.000001, 1e-6) === '1.0000000000', 'tonnes -> grams');
check(UnitConversion::roundToStep(0.000001, 0.000001, 0.000001) === '0.0000010000', 'step 1 g in tonnes');
check(UnitConversion::roundStorage(0.000001) === '0.0000010000', 'roundStorage keeps micro');
check(UnitConversion::format(NAN) === '0.0000000000', 'format non-finite is zero');

// Литр -> миллилитр (factor 1e-3), контроль регрессии
check(UnitConversion::toStorage(1.0, 1e-3) === '0.0010000000', '1 ml in litres');

echo $failures === 0 ? "\nquantity-precision: ok\n" : "\nquantity-precision: {$failures} failure(s)\n";
exit($failures === 0 ? 0 : 1);
