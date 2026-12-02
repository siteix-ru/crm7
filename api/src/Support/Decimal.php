<?php

declare(strict_types=1);

namespace App\Support;

/**
 * Decimal arithmetic for stock quantities (10 fractional digits).
 *
 * Работает со строками, а не с float: количество не теряет точность и не
 * упирается в 64-битный int. Раньше класс был integer-scaled (scale 5), из-за
 * чего «1 г в тоннах» (1e-6) не помещался; scale 10 покрывает такие единицы.
 *
 * Канонический вид — строка с ровно SCALE знаками после точки, без ведущих нулей.
 */
final class Decimal
{
    /** Знаков после точки. Должно совпадать с DECIMAL(30,10) и UnitConversion::STORAGE_PRECISION. */
    public const SCALE = 10;

    /** Предел целой части: защита от мусорного ввода, DECIMAL(30,10) вмещает 20. */
    private const MAX_INTEGER_DIGITS = 18;

    /** @return string canonical value with exactly SCALE decimal places */
    public static function parse(mixed $raw): string
    {
        if (is_int($raw)) {
            $text = (string) $raw;
        } elseif (is_string($raw)) {
            $text = trim($raw);
        } else {
            throw new \InvalidArgumentException('invalid decimal');
        }

        if ($text === '' || preg_match('/^-?[0-9]+(?:\.[0-9]{1,' . self::SCALE . '})?$/', $text) !== 1) {
            throw new \InvalidArgumentException('invalid decimal');
        }

        $negative = $text[0] === '-';

        if ($negative) {
            $text = substr($text, 1);
        }

        $parts = explode('.', $text, 2);
        $integer = ltrim($parts[0], '0');

        if ($integer === '') {
            $integer = '0';
        }

        if (strlen($integer) > self::MAX_INTEGER_DIGITS) {
            throw new \InvalidArgumentException('decimal out of range');
        }

        $fraction = str_pad($parts[1] ?? '', self::SCALE, '0');

        if ($integer === '0' && trim($fraction, '0') === '') {
            $negative = false;
        }

        return ($negative ? '-' : '') . $integer . '.' . $fraction;
    }

    public static function add(string $a, string $b): string
    {
        return self::combine(self::parse($a), self::parse($b), false);
    }

    public static function sub(string $a, string $b): string
    {
        return self::combine(self::parse($a), self::parse($b), true);
    }

    public static function compare(string $a, string $b): int
    {
        [$negativeA, $digitsA] = self::parts(self::parse($a));
        [$negativeB, $digitsB] = self::parts(self::parse($b));

        if ($negativeA !== $negativeB) {
            return $negativeA ? -1 : 1;
        }

        $magnitude = self::compareMagnitude($digitsA, $digitsB);

        return $negativeA ? -$magnitude : $magnitude;
    }

    private static function combine(string $a, string $b, bool $subtract): string
    {
        [$negativeA, $digitsA] = self::parts($a);
        [$negativeB, $digitsB] = self::parts($b);

        if ($subtract) {
            $negativeB = !$negativeB;
        }

        if ($negativeA === $negativeB) {
            return self::format($negativeA, self::addMagnitude($digitsA, $digitsB));
        }

        $magnitude = self::compareMagnitude($digitsA, $digitsB);

        if ($magnitude === 0) {
            return self::format(false, '0');
        }

        return $magnitude > 0
            ? self::format($negativeA, self::subMagnitude($digitsA, $digitsB))
            : self::format($negativeB, self::subMagnitude($digitsB, $digitsA));
    }

    /**
     * Каноническая строка -> [знак, цифры без точки и ведущих нулей].
     *
     * @return array{0: bool, 1: string}
     */
    private static function parts(string $canonical): array
    {
        $negative = $canonical !== '' && $canonical[0] === '-';
        $text = $negative ? substr($canonical, 1) : $canonical;
        $digits = ltrim(str_replace('.', '', $text), '0');

        if ($digits === '') {
            return [false, '0'];
        }

        return [$negative, $digits];
    }

    private static function compareMagnitude(string $a, string $b): int
    {
        $length = strlen($a) <=> strlen($b);

        return $length !== 0 ? $length : (strcmp($a, $b) <=> 0);
    }

    private static function addMagnitude(string $a, string $b): string
    {
        $i = strlen($a) - 1;
        $j = strlen($b) - 1;
        $carry = 0;
        $out = '';

        while ($i >= 0 || $j >= 0 || $carry > 0) {
            $sum = ($i >= 0 ? (int) $a[$i] : 0) + ($j >= 0 ? (int) $b[$j] : 0) + $carry;
            $out = ($sum % 10) . $out;
            $carry = intdiv($sum, 10);
            $i--;
            $j--;
        }

        return $out;
    }

    /** $a >= $b (по модулю). */
    private static function subMagnitude(string $a, string $b): string
    {
        $i = strlen($a) - 1;
        $j = strlen($b) - 1;
        $borrow = 0;
        $out = '';

        while ($i >= 0) {
            $diff = (int) $a[$i] - ($j >= 0 ? (int) $b[$j] : 0) - $borrow;

            if ($diff < 0) {
                $diff += 10;
                $borrow = 1;
            } else {
                $borrow = 0;
            }

            $out = $diff . $out;
            $i--;
            $j--;
        }

        $out = ltrim($out, '0');

        return $out === '' ? '0' : $out;
    }

    private static function format(bool $negative, string $digits): string
    {
        $digits = str_pad($digits, self::SCALE + 1, '0', STR_PAD_LEFT);
        $integer = substr($digits, 0, -self::SCALE);
        $fraction = substr($digits, -self::SCALE);
        $isZero = ltrim($digits, '0') === '';

        return ($negative && !$isZero ? '-' : '') . $integer . '.' . $fraction;
    }
}
