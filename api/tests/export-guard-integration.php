<?php

declare(strict_types=1);

require __DIR__ . '/../src/autoload.php';
require __DIR__ . '/export-test-config.php';

use App\Export\ExportGuard;
use App\Http\HttpException;

/** @return array{0:string,1:string,2:string,3:string} */
function guardCredentials(): array
{
    $keys = [
        'CRM_STOCK_TEST_DSN', 'CRM_STOCK_TEST_DB', 'CRM_STOCK_TEST_USER',
        'CRM_STOCK_TEST_PASS', 'CRM_STOCK_TEST_ALLOW_HOST',
    ];
    $env = [];

    foreach ($keys as $key) {
        $env[$key] = getenv($key);
    }

    try {
        $cfg = stockReservationTestConfig($env);
    } catch (RuntimeException $exception) {
        fwrite(STDERR, 'REFUSE: ' . $exception->getMessage() . "\n");
        exit(1);
    }

    if (strpos($cfg['dsn'], 'dbname=' . $cfg['db']) === false) {
        fwrite(STDERR, "REFUSE: DSN/DB mismatch\n");
        exit(1);
    }

    return [$cfg['dsn'], $cfg['db'], $cfg['user'], $cfg['pass']];
}

function guardPdo(): PDO
{
    [$dsn, , $user, $pass] = guardCredentials();

    return new PDO($dsn, $user, $pass, [
        PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
        PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
        PDO::ATTR_EMULATE_PREPARES => false,
    ]);
}

function guardFromEnv(PDO $pdo): ExportGuard
{
    $keys = [
        'CRM_EXPORT_GUARD_ENABLED', 'CRM_EXPORT_GUARD_GLOBAL_SLOTS',
        'CRM_EXPORT_GUARD_LOCK_TIMEOUT', 'CRM_EXPORT_GUARD_LIMITS',
    ];
    $env = [];

    foreach ($keys as $key) {
        $env[$key] = getenv($key);
    }

    return ExportGuard::fromEnvironment($env, $pdo);
}

if (($argv[1] ?? '') === '--worker') {
    $role = (string) $argv[2];
    $userId = (int) $argv[3];
    $barrier = (string) $argv[4];
    $hold = (int) $argv[5];
    $expected = (int) $argv[6];

    $pdo = guardPdo();
    file_put_contents("$barrier/$role.ready", '1');

    $deadline = microtime(true) + 30;
    while (count(glob("$barrier/*.ready") ?: []) < $expected && microtime(true) < $deadline) {
        usleep(10000);
    }

    try {
        $result = guardFromEnv($pdo)->run('requests.csv', $userId, 10, static function () use ($hold): string {
            if ($hold > 0) {
                sleep($hold);
            }

            return 'ok';
        });
        $outcome = $result === 'ok' ? 'ok' : 'unexpected';
    } catch (HttpException $exception) {
        $outcome = $exception->errorCode;
    }

    file_put_contents("$barrier/$role.result", $outcome);
    exit(0);
}

if (getenv('CRM_STOCK_TEST_DSN') === false || getenv('CRM_STOCK_TEST_DB') === false) {
    echo "SKIP: задайте CRM_STOCK_TEST_DSN/CRM_STOCK_TEST_DB и CRM_EXPORT_GUARD_* для интеграционного теста\n";
    exit(0);
}

guardCredentials();
$failures = [];

function guardCheck(bool $condition, string $name, array &$failures): void
{
    echo ($condition ? 'ok   ' : 'FAIL ') . $name . "\n";

    if (!$condition) {
        $failures[] = $name;
    }
}

/** @param array<string, array{0:int,1:int}> $workers */
function runPhase(int $slots, array $workers): array
{
    putenv('CRM_EXPORT_GUARD_GLOBAL_SLOTS=' . $slots);

    $barrier = sys_get_temp_dir() . '/crm7_export_guard_' . bin2hex(random_bytes(4));
    mkdir($barrier);
    $php = escapeshellarg(PHP_BINARY);
    $script = escapeshellarg(__DIR__ . '/export-guard-integration.php');
    $expected = count($workers);

    foreach ($workers as $role => [$userId, $hold]) {
        proc_open(
            "$php $script --worker " . escapeshellarg($role) . ' ' . escapeshellarg((string) $userId) . ' '
                . escapeshellarg($barrier) . ' ' . escapeshellarg((string) $hold) . ' ' . escapeshellarg((string) $expected),
            [1 => ['file', "$barrier/$role.out", 'w'], 2 => ['file', "$barrier/$role.err", 'w']],
            $pipes
        );
    }

    $deadline = microtime(true) + 60;

    while (count(glob("$barrier/*.result") ?: []) < $expected && microtime(true) < $deadline) {
        usleep(100000);
    }

    $outcomes = [];

    foreach (array_keys($workers) as $role) {
        $file = "$barrier/$role.result";
        $outcomes[$role] = is_file($file) ? trim((string) file_get_contents($file)) : 'timeout';
    }

    foreach (glob("$barrier/*") ?: [] as $file) {
        unlink($file);
    }
    rmdir($barrier);

    return $outcomes;
}

// Фаза 1: два глобальных слота — проверяем per-user и изоляцию пользователей.
$phase1 = runPhase(2, ['A' => [1, 3], 'B' => [1, 0], 'C' => [2, 0]]);
guardCheck($phase1['A'] === 'ok', 'первый экспорт пользователя 1 разрешён', $failures);
guardCheck($phase1['B'] === 'export_busy', 'второй concurrent экспорт того же пользователя — 429', $failures);
guardCheck($phase1['C'] === 'ok', 'разные пользователи используют разные слоты', $failures);

// Фаза 2: один глобальный слот — проверяем capacity.
$phase2 = runPhase(1, ['D' => [3, 3], 'E' => [4, 0]]);
guardCheck($phase2['D'] === 'ok', 'экспорт владельца глобального слота разрешён', $failures);
guardCheck($phase2['E'] === 'export_capacity', 'превышение global capacity — 503', $failures);

// После освобождения повторный вызов должен получить блокировку.
$pdo = guardPdo();
putenv('CRM_EXPORT_GUARD_GLOBAL_SLOTS=1');
$after = guardFromEnv($pdo)->run('requests.csv', 3, 10, static fn(): string => 'ok');
guardCheck($after === 'ok', 'после завершения блокировка освобождена', $failures);

if ($failures !== []) {
    fwrite(STDERR, sprintf("\nПровалено проверок: %d\n", count($failures)));
    exit(1);
}

echo "\nВсе интеграционные проверки ExportGuard пройдены\n";
