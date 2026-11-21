<?php

declare(strict_types=1);

require __DIR__ . '/../src/autoload.php';

use App\Core\Config;
use App\Export\ExportGuard;

/**
 * Проверка обычного пути конфигурации приложения: Config::load(.env) → Config::get → ExportGuard.
 * Запускается отдельным процессом в наборе api/tests, поэтому static Config::$loaded не мешает.
 */

foreach ([
    'CRM_EXPORT_GUARD_ENABLED',
    'CRM_EXPORT_GUARD_GLOBAL_SLOTS',
    'CRM_EXPORT_GUARD_LOCK_TIMEOUT',
    'CRM_EXPORT_GUARD_LIMITS',
] as $key) {
    putenv($key);
}

$limits = [
    'requests.csv' => 100, 'requests.txt' => 100, 'requests.xlsx' => 50, 'requests.pdf' => 50,
    'stocks.csv' => 100, 'stocks.txt' => 100, 'stocks.xlsx' => 50, 'stocks.pdf' => 50,
    'reports.csv' => 100, 'reports.txt' => 100, 'reports.xlsx' => 50, 'reports.pdf' => 50,
];
$file = sys_get_temp_dir() . '/crm7_export_guard_config_' . bin2hex(random_bytes(4)) . '.env';
$contents = [
    'CRM_EXPORT_GUARD_ENABLED=1',
    'CRM_EXPORT_GUARD_GLOBAL_SLOTS=2',
    'CRM_EXPORT_GUARD_LOCK_TIMEOUT=0',
    'CRM_EXPORT_GUARD_LIMITS=' . json_encode($limits),
];
file_put_contents($file, implode("\n", $contents) . "\n");

$failures = [];

try {
    Config::load($file);
    $guard = ExportGuard::fromConfig();

    if ($guard->limitFor('requests.csv') !== 100) {
        $failures[] = 'лимит из .env не прочитан';
    }

    if ($guard->limitFor('reports.pdf') !== 50) {
        $failures[] = 'второй лимит из .env не прочитан';
    }

    echo $failures === []
        ? "ok   Config::load(.env) → ExportGuard::fromConfig работает\n"
        : "FAIL Config::load(.env) → ExportGuard::fromConfig работает\n";
} catch (Throwable $exception) {
    echo "FAIL Config::load(.env) → ExportGuard::fromConfig работает: " . get_class($exception) . "\n";
    $failures[] = 'exception';
} finally {
    @unlink($file);
}

if ($failures !== []) {
    exit(1);
}
