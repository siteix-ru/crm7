<?php

declare(strict_types=1);

namespace App\Clients;

/** Типы клиентов и правила заполнения реквизитов. */
final class ClientTypes
{
    public const INDIVIDUAL = 'individual';
    public const IP = 'ip';
    public const SELF_EMPLOYED = 'self_employed';
    public const LEGAL = 'legal';

    /** @return array<int, array{code: string, title: string}> */
    public static function all(): array
    {
        return [
            ['code' => self::INDIVIDUAL, 'title' => 'Физлицо'],
            ['code' => self::IP, 'title' => 'ИП'],
            ['code' => self::SELF_EMPLOYED, 'title' => 'Самозанятый'],
            ['code' => self::LEGAL, 'title' => 'Юрлицо'],
        ];
    }

    public static function isValid(string $type): bool
    {
        return in_array($type, array_column(self::all(), 'code'), true);
    }

    public static function normalize(string $type): string
    {
        return self::isValid($type) ? $type : self::INDIVIDUAL;
    }

    public static function title(string $type): string
    {
        foreach (self::all() as $item) {
            if ($item['code'] === $type) {
                return $item['title'];
            }
        }

        return self::all()[0]['title'];
    }

    public static function validate(string $type, string $name, string $company, string $inn): ?string
    {
        $type = self::normalize($type);
        $company = trim($company);
        $inn = preg_replace('/\D+/', '', $inn) ?? '';

        if (mb_strlen(trim($name)) < 2) {
            return 'Укажите имя клиента';
        }

        if ($type === self::LEGAL) {
            if ($company === '') {
                return 'Для юрлица укажите компанию';
            }

            if (!preg_match('/^\d{10}$/', $inn)) {
                return 'ИНН юрлица — 10 цифр';
            }
        }

        if (($type === self::IP || $type === self::SELF_EMPLOYED) && !preg_match('/^\d{12}$/', $inn)) {
            return 'ИНН ИП и самозанятого — 12 цифр';
        }

        if ($type === self::INDIVIDUAL && $inn !== '' && !preg_match('/^\d{10}(\d{2})?$/', $inn)) {
            return 'ИНН — 10 или 12 цифр';
        }

        return null;
    }
}
