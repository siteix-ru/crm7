<?php

declare(strict_types=1);

namespace App\Export;

use App\Core\Config;
use App\Core\Database;
use App\Core\Logger;
use App\Http\HttpException;
use PDO;
use PDOException;
use Throwable;

/**
 * Admission control для экспортов: row-count лимиты по resource class,
 * per-user и global concurrency через MariaDB named locks.
 *
 * Конфигурация читается через Config API (тот же .env, что и остальное приложение).
 * При отсутствии/некорректной конфигурации работает fail-closed.
 * Email-экспорты используют базовый resource class экспорта — отдельных email-лимитов нет.
 */
final class ExportGuard
{
    public const REQUIRED_CLASSES = [
        'requests.csv', 'requests.txt', 'requests.xlsx', 'requests.pdf',
        'stocks.csv', 'stocks.txt', 'stocks.xlsx', 'stocks.pdf',
        'reports.csv', 'reports.txt', 'reports.xlsx', 'reports.pdf',
    ];

    private const GLOBAL_LOCK_PREFIX = 'crm7_exp:g:';
    private const USER_LOCK_PREFIX = 'crm7_exp:u:';

    private function __construct(
        private readonly array $limits,
        private readonly int $globalSlots,
        private readonly int $lockTimeout,
        private readonly ?PDO $pdo = null
    ) {
    }

    /** Конфигурация приложения (Config::get читает .env, загруженный Config::load). */
    public static function fromConfig(?PDO $pdo = null): self
    {
        $keys = [
            'CRM_EXPORT_GUARD_ENABLED',
            'CRM_EXPORT_GUARD_GLOBAL_SLOTS',
            'CRM_EXPORT_GUARD_LOCK_TIMEOUT',
            'CRM_EXPORT_GUARD_LIMITS',
        ];
        $env = [];

        foreach ($keys as $key) {
            $env[$key] = Config::get($key);
        }

        return self::fromEnvironment($env, $pdo);
    }

    /** @param array<string, string|false|null> $env */
    public static function fromEnvironment(array $env, ?PDO $pdo = null): self
    {
        $value = static fn(string $key): string => (string) ($env[$key] ?? '');

        if ($value('CRM_EXPORT_GUARD_ENABLED') !== '1') {
            throw self::unavailable();
        }

        $rawLimits = $value('CRM_EXPORT_GUARD_LIMITS');
        $limits = self::parseLimits($rawLimits);

        $slots = $value('CRM_EXPORT_GUARD_GLOBAL_SLOTS');
        $timeout = $value('CRM_EXPORT_GUARD_LOCK_TIMEOUT');

        if (preg_match('/^[1-9]\d*$/', $slots) !== 1 || preg_match('/^\d+$/', $timeout) !== 1) {
            throw self::unavailable();
        }

        if ((int) $slots > 64 || (int) $timeout > 60) {
            throw self::unavailable();
        }

        return new self($limits, (int) $slots, (int) $timeout, $pdo);
    }

    /** @return array<string, int> */
    private static function parseLimits(string $raw): array
    {
        if ($raw === '') {
            throw self::unavailable();
        }

        // json_decode не сообщает о дублях — проверяем ключи верхнего уровня явно.
        preg_match_all('/"([^"]+)"\s*:/', $raw, $matches);
        $keys = $matches[1] ?? [];

        if (count($keys) !== count(array_unique($keys))) {
            throw self::unavailable();
        }

        $limits = json_decode($raw, true);

        if (!is_array($limits) || array_is_list($limits)) {
            throw self::unavailable();
        }

        $allowed = array_flip(self::REQUIRED_CLASSES);

        foreach ($limits as $class => $limit) {
            if (!is_string($class) || !isset($allowed[$class]) || !is_int($limit) || $limit < 1) {
                throw self::unavailable();
            }
        }

        foreach (self::REQUIRED_CLASSES as $class) {
            if (!array_key_exists($class, $limits)) {
                throw self::unavailable();
            }
        }

        return $limits;
    }

    public static function resourceClass(string $route, string $format): string
    {
        $format = strtolower(trim($format));

        if (!in_array($format, ['csv', 'txt', 'xlsx', 'pdf'], true)) {
            throw self::unavailable();
        }

        if (!in_array($route, ['requests', 'stocks', 'reports'], true)) {
            throw self::unavailable();
        }

        return $route . '.' . $format;
    }

    public function limitFor(string $resourceClass): int
    {
        $limit = $this->limits[$resourceClass] ?? 0;

        if ($limit < 1) {
            throw self::unavailable();
        }

        return $limit;
    }

    /** @return mixed Результат полной операции экспорта */
    public function run(string $resourceClass, int $userId, int $rows, callable $operation): mixed
    {
        $limit = $this->limits[$resourceClass] ?? null;

        if (!is_int($limit) || $limit < 1) {
            throw self::unavailable();
        }

        if ($rows > $limit) {
            throw new HttpException(
                422,
                'export_too_large',
                'Выбранный объём превышает лимит экспорта (' . $limit . ' строк). Уменьшите период или фильтры.'
            );
        }

        $pdo = $this->pdo;
        $acquired = [];
        $releaseFailed = false;
        $result = null;

        try {
            if ($pdo === null) {
                $pdo = Database::pdo();
            }

            $slot = $this->acquireGlobal($pdo);
            $acquired[] = $slot;

            $userLock = self::USER_LOCK_PREFIX . substr(hash('sha256', 'user:' . $userId), 0, 32);

            if (!$this->acquire($pdo, $userLock)) {
                throw new HttpException(429, 'export_busy', 'Другой экспорт этого пользователя уже выполняется');
            }

            $acquired[] = $userLock;

            // Полный lifecycle экспорта (fetch + transform + generation + send)
            // выполняется внутри критической секции.
            $result = $operation();
        } catch (PDOException $exception) {
            self::safeLog('ExportGuard database error', ['message' => $exception->getMessage()]);

            throw self::unavailable();
        } finally {
            foreach (array_reverse($acquired) as $lockName) {
                if ($pdo !== null && !$this->release($pdo, $lockName)) {
                    $releaseFailed = true;
                }
            }
        }

        if ($releaseFailed) {
            throw self::unavailable();
        }

        return $result;
    }

    private function acquireGlobal(PDO $pdo): string
    {
        for ($slot = 0; $slot < $this->globalSlots; $slot++) {
            $name = self::GLOBAL_LOCK_PREFIX . $slot;

            if ($this->acquire($pdo, $name)) {
                return $name;
            }
        }

        throw new HttpException(503, 'export_capacity', 'Свободные слоты экспорта временно отсутствуют');
    }

    private function acquire(PDO $pdo, string $name): bool
    {
        $stmt = $pdo->prepare('SELECT GET_LOCK(?, ?)');
        $stmt->execute([$name, $this->lockTimeout]);

        return (int) $stmt->fetchColumn() === 1;
    }

    private function release(PDO $pdo, string $name): bool
    {
        try {
            $stmt = $pdo->prepare('SELECT RELEASE_LOCK(?)');
            $stmt->execute([$name]);
            $released = (int) $stmt->fetchColumn() === 1;

            if (!$released) {
                self::safeLog('ExportGuard RELEASE_LOCK unexpected result', ['lock' => $name]);
            }

            return $released;
        } catch (Throwable $exception) {
            self::safeLog('ExportGuard RELEASE_LOCK error', ['message' => $exception->getMessage()]);

            return false;
        }
    }

    private static function unavailable(): HttpException
    {
        return new HttpException(503, 'export_unavailable', 'Экспорт временно недоступен');
    }

    private static function safeLog(string $message, array $context = []): void
    {
        try {
            Logger::error($message, $context);
        } catch (Throwable) {
            // Логирование не должно менять результат экспорта.
        }
    }
}
