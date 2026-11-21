<?php

declare(strict_types=1);

/**
 * Валидация конфигурации интеграционного теста резервирования.
 * Чистая функция: не подключается к БД и не выполняет DDL.
 */

/** @param array<string, string|false> $env */
function stockReservationTestConfig(array $env): array
{
    $db = valueOf($env, 'CRM_STOCK_TEST_DB');
    $dsn = valueOf($env, 'CRM_STOCK_TEST_DSN');

    if ($db === '' || preg_match('/^crm_test_[A-Za-z0-9_]+$/', $db) !== 1) {
        throw new RuntimeException('CRM_STOCK_TEST_DB должен быть disposable БД с префиксом crm_test_');
    }

    if ($dsn === '') {
        throw new RuntimeException('CRM_STOCK_TEST_DSN обязателен');
    }

    $params = parseMysqlDsn($dsn);
    $dsnDb = $params['dbname'] ?? '';

    if ($dsnDb === '' || $dsnDb !== $db) {
        throw new RuntimeException('dbname в CRM_STOCK_TEST_DSN должен в точности совпадать с CRM_STOCK_TEST_DB');
    }

    $host = $params['host'] ?? '';

    if ($host === '') {
        throw new RuntimeException('В CRM_STOCK_TEST_DSN должен быть явно задан host');
    }

    if (!isLoopbackHost($host)) {
        $allowed = valueOf($env, 'CRM_STOCK_TEST_ALLOW_HOST');

        if ($allowed === '' || $allowed !== $host) {
            throw new RuntimeException(
                'Удалённый host разрешён только при явном CRM_STOCK_TEST_ALLOW_HOST, равном host из DSN'
            );
        }
    }

    return [
        'dsn' => $dsn,
        'db' => $db,
        'user' => valueOf($env, 'CRM_STOCK_TEST_USER'),
        'pass' => valueOf($env, 'CRM_STOCK_TEST_PASS'),
        'host' => $host,
    ];
}

/** @param array<string, string|false> $env */
function valueOf(array $env, string $key): string
{
    $value = $env[$key] ?? false;

    return $value === false ? '' : (string) $value;
}

/** @return array<string, string> */
function parseMysqlDsn(string $dsn): array
{
    $separator = strpos($dsn, ':');

    if ($separator === false || strtolower(substr($dsn, 0, $separator)) !== 'mysql') {
        throw new RuntimeException('CRM_STOCK_TEST_DSN должен быть PDO DSN драйвера mysql');
    }

    $params = [];
    $pairs = explode(';', substr($dsn, $separator + 1));

    foreach ($pairs as $pair) {
        if ($pair === '') {
            continue;
        }

        if (substr_count($pair, '=') !== 1) {
            throw new RuntimeException('Некорректный или неоднозначный CRM_STOCK_TEST_DSN');
        }

        [$key, $value] = explode('=', $pair, 2);
        $key = strtolower(trim($key));
        $value = trim($value);

        if ($key === '' || $value === '') {
            throw new RuntimeException('Некорректный или неоднозначный CRM_STOCK_TEST_DSN');
        }

        if (array_key_exists($key, $params)) {
            throw new RuntimeException('Повторяющийся параметр в CRM_STOCK_TEST_DSN: ' . $key);
        }

        $params[$key] = $value;
    }

    return $params;
}

function isLoopbackHost(string $host): bool
{
    $host = strtolower($host);

    return in_array($host, ['localhost', '127.0.0.1', '::1', '[::1]'], true)
        || preg_match('/^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/', $host) === 1;
}
