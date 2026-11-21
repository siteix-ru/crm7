<?php

declare(strict_types=1);

require __DIR__ . '/../src/autoload.php';

use App\Export\ExportGuard;
use App\Http\HttpException;

$failures = [];

function check(bool $condition, string $name, array &$failures): void
{
    echo ($condition ? 'ok   ' : 'FAIL ') . $name . "\n";

    if (!$condition) {
        $failures[] = $name;
    }
}

function expectHttp(callable $call, int $status, string $code, string $name, array &$failures): void
{
    try {
        $call();
        check(false, $name, $failures);
    } catch (HttpException $exception) {
        check($exception->status === $status && $exception->errorCode === $code, $name, $failures);
    }
}

final class LockRegistry
{
    /** @var array<string, int> */
    public array $holders = [];

    public function acquire(int $connection, string $name): int
    {
        if (isset($this->holders[$name])) {
            return 0;
        }

        $this->holders[$name] = $connection;

        return 1;
    }

    public function release(int $connection, string $name): int
    {
        if (($this->holders[$name] ?? null) !== $connection) {
            return 0;
        }

        unset($this->holders[$name]);

        return 1;
    }
}

final class GuardStatement extends PDOStatement
{
    public ?array $lastParams = null;
    /** @var null|callable(array):mixed */
    public $resolver = null;
    public ?Throwable $failure = null;

    public function __construct(public string $query)
    {
    }

    public function execute(?array $params = null): bool
    {
        $this->lastParams = $params;

        if ($this->failure !== null) {
            throw $this->failure;
        }

        return true;
    }

    public function fetchColumn(int $column = 0): mixed
    {
        if ($this->resolver !== null) {
            return ($this->resolver)($this->lastParams ?? []);
        }

        return 1;
    }

    public function fetchAll(int $mode = PDO::FETCH_DEFAULT, mixed ...$args): array
    {
        return [];
    }
}

final class GuardPdo extends PDO
{
    /** @var list<GuardStatement> */
    public array $statements = [];
    /** @var array<string, int> */
    public array $lockResults = [];
    /** @var array<string, Throwable> */
    public array $lockFailures = [];
    public bool $releaseFails = false;
    public ?Throwable $prepareFailure = null;

    public function __construct(
        private readonly int $connectionId,
        private readonly LockRegistry $registry
    ) {
    }

    public function prepare(string $query, array $options = []): PDOStatement|false
    {
        if ($this->prepareFailure !== null) {
            throw $this->prepareFailure;
        }

        $stmt = new GuardStatement($query);

        if (str_contains($query, 'GET_LOCK')) {
            $stmt->resolver = function (array $params): int {
                $name = (string) ($params[0] ?? '');

                if (isset($this->lockFailures[$name])) {
                    throw $this->lockFailures[$name];
                }

                if (array_key_exists($name, $this->lockResults)) {
                    return $this->lockResults[$name];
                }

                return $this->registry->acquire($this->connectionId, $name);
            };
        } elseif (str_contains($query, 'RELEASE_LOCK')) {
            $stmt->resolver = function (array $params): int {
                if ($this->releaseFails) {
                    throw new PDOException('release failed');
                }

                return $this->registry->release($this->connectionId, (string) ($params[0] ?? ''));
            };
        }

        $this->statements[] = $stmt;

        return $stmt;
    }

    /** @return list<string> */
    public function queries(): array
    {
        return array_map(static fn(GuardStatement $s): string => $s->query, $this->statements);
    }
}

/** @return array<string, string> */
function env(array $overrides = []): array
{
    $limits = [
        'requests.csv' => 100, 'requests.txt' => 100, 'requests.xlsx' => 50, 'requests.pdf' => 50,
        'stocks.csv' => 100, 'stocks.txt' => 100, 'stocks.xlsx' => 50, 'stocks.pdf' => 50,
        'reports.csv' => 100, 'reports.txt' => 100, 'reports.xlsx' => 50, 'reports.pdf' => 50,
    ];

    return array_merge([
        'CRM_EXPORT_GUARD_ENABLED' => '1',
        'CRM_EXPORT_GUARD_GLOBAL_SLOTS' => '1',
        'CRM_EXPORT_GUARD_LOCK_TIMEOUT' => '0',
        'CRM_EXPORT_GUARD_LIMITS' => json_encode($limits),
    ], $overrides);
}

function pdo(LockRegistry $registry, int $id = 1): GuardPdo
{
    return new GuardPdo($id, $registry);
}

// --- Config validation -------------------------------------------------------
$registry = new LockRegistry();
$guard = ExportGuard::fromEnvironment(env(), pdo($registry));
check($guard !== null, 'валидная конфигурация принимается', $failures);
check($guard->limitFor('requests.csv') === 100, 'limitFor возвращает лимит класса', $failures);

expectHttp(static fn() => ExportGuard::fromEnvironment(env(['CRM_EXPORT_GUARD_ENABLED' => '0']), pdo(new LockRegistry())),
    503, 'export_unavailable', 'guard выключен — fail-closed', $failures);
expectHttp(static fn() => ExportGuard::fromEnvironment(env(['CRM_EXPORT_GUARD_GLOBAL_SLOTS' => '0']), pdo(new LockRegistry())),
    503, 'export_unavailable', 'нулевые слоты — fail-closed', $failures);
expectHttp(static fn() => ExportGuard::fromEnvironment(env(['CRM_EXPORT_GUARD_GLOBAL_SLOTS' => '65']), pdo(new LockRegistry())),
    503, 'export_unavailable', 'слишком много слотов — fail-closed', $failures);
expectHttp(static fn() => ExportGuard::fromEnvironment(env(['CRM_EXPORT_GUARD_LOCK_TIMEOUT' => '61']), pdo(new LockRegistry())),
    503, 'export_unavailable', 'слишком большой timeout — fail-closed', $failures);
expectHttp(static fn() => ExportGuard::fromEnvironment(env(['CRM_EXPORT_GUARD_LIMITS' => 'not-json']), pdo(new LockRegistry())),
    503, 'export_unavailable', 'невалидный JSON — fail-closed', $failures);
expectHttp(static fn() => ExportGuard::fromEnvironment(env(['CRM_EXPORT_GUARD_LIMITS' => '[]']), pdo(new LockRegistry())),
    503, 'export_unavailable', 'список вместо карты — fail-closed', $failures);
expectHttp(static fn() => ExportGuard::fromEnvironment(env(['CRM_EXPORT_GUARD_LIMITS' => '{"requests.csv":-1}']), pdo(new LockRegistry())),
    503, 'export_unavailable', 'отрицательный лимит — fail-closed', $failures);
expectHttp(static fn() => ExportGuard::fromEnvironment(env(['CRM_EXPORT_GUARD_LIMITS' => '{"requests.csv":100,"requests.csv":50}']), pdo(new LockRegistry())),
    503, 'export_unavailable', 'дубли ключа JSON — fail-closed', $failures);
expectHttp(static fn() => ExportGuard::fromEnvironment(env(['CRM_EXPORT_GUARD_LIMITS' => json_encode([
    'requests.csv' => 100, 'requests.txt' => 100, 'requests.xlsx' => 50, 'requests.pdf' => 50,
    'stocks.csv' => 100, 'stocks.txt' => 100, 'stocks.xlsx' => 50, 'stocks.pdf' => 50,
    'reports.csv' => 100, 'reports.txt' => 100, 'reports.xlsx' => 50, 'reports.pdf' => 50,
    'extra.class' => 10,
])]), pdo(new LockRegistry())), 503, 'export_unavailable', 'неожиданное поле — fail-closed', $failures);

// --- Resource classes --------------------------------------------------------
check(ExportGuard::resourceClass('requests', ' CSV ') === 'requests.csv', 'формат нормализуется', $failures);
check(ExportGuard::resourceClass('stocks', 'PDF') === 'stocks.pdf', 'все поддерживаемые форматы', $failures);
expectHttp(static fn() => ExportGuard::resourceClass('unknown', 'csv'), 503, 'export_unavailable', 'неизвестный route — отказ', $failures);
expectHttp(static fn() => ExportGuard::resourceClass('requests', 'docx'), 503, 'export_unavailable', 'неизвестный формат — отказ', $failures);

// --- Row limit ---------------------------------------------------------------
$registry = new LockRegistry();
$pdoLimit = pdo($registry);
$guardLimit = ExportGuard::fromEnvironment(env(), $pdoLimit);
expectHttp(static fn() => $guardLimit->run('requests.csv', 1, 101, static fn() => 'ok'),
    422, 'export_too_large', 'превышение лимита строк — 422', $failures);
check($pdoLimit->statements === [], 'row guard не выполняет SQL', $failures);

// --- Lock scope и order ------------------------------------------------------
$registry = new LockRegistry();
$pdo = pdo($registry);
$guard = ExportGuard::fromEnvironment(env(), $pdo);
$heldDuringOperation = null;
$result = $guard->run('requests.csv', 7, 10, function () use ($registry, &$heldDuringOperation): string {
    $probe = pdo($registry, 99);
    $stmt = $probe->prepare('SELECT GET_LOCK(?, 0)');
    $stmt->execute(['crm7_exp:g:0']);
    $heldDuringOperation = (int) $stmt->fetchColumn() === 0;

    return 'done';
});
check($result === 'done', 'операция выполняется', $failures);
check($heldDuringOperation === true, 'глобальный лок удерживается во время операции', $failures);
check($registry->holders === [], 'локи освобождены после операции', $failures);
$queries = $pdo->queries();
check(count($queries) === 4, 'два acquisition и два release', $failures);
check(strpos($queries[0], 'GET_LOCK') !== false && strpos($queries[1], 'GET_LOCK') !== false, 'сначала global, затем user', $failures);
check(strpos($queries[2], 'RELEASE_LOCK') !== false && strpos($queries[3], 'RELEASE_LOCK') !== false, 'release в reverse order', $failures);

// --- Partial acquisition -----------------------------------------------------
$registry = new LockRegistry();
$pdo = pdo($registry);
$pdo->lockResults['crm7_exp:g:0'] = 0;
$guard = ExportGuard::fromEnvironment(env(), $pdo);
expectHttp(static fn() => $guard->run('requests.csv', 7, 10, static fn() => 'ok'),
    503, 'export_capacity', 'global capacity недоступен — 503', $failures);
check($registry->holders === [], 'при провале global локов нет', $failures);

$registry = new LockRegistry();
$pdo = pdo($registry);
$userLock = 'crm7_exp:u:' . substr(hash('sha256', 'user:7'), 0, 32);
$pdo->lockResults[$userLock] = 0;
$guard = ExportGuard::fromEnvironment(env(), $pdo);
expectHttp(static fn() => $guard->run('requests.csv', 7, 10, static fn() => 'ok'),
    429, 'export_busy', 'per-user concurrency — 429', $failures);
check($registry->holders === [], 'per-user failure освобождает global', $failures);

// --- Exceptions --------------------------------------------------------------
$registry = new LockRegistry();
$pdo = pdo($registry);
$guard = ExportGuard::fromEnvironment(env(), $pdo);
try {
    $guard->run('requests.csv', 7, 10, static function (): void { throw new RuntimeException('original'); });
    check(false, 'original exception сохранён', $failures);
} catch (RuntimeException $exception) {
    check($exception->getMessage() === 'original', 'original exception сохранён', $failures);
}
check($registry->holders === [], 'release после ошибки генерации', $failures);

$registry = new LockRegistry();
$pdo = pdo($registry);
$pdo->prepareFailure = new PDOException('SQLSTATE[HY000]: connection failed');
$guard = ExportGuard::fromEnvironment(env(), $pdo);
expectHttp(static fn() => $guard->run('requests.csv', 7, 10, static fn() => 'ok'),
    503, 'export_unavailable', 'PDO acquisition error — безопасный 503', $failures);
check($registry->holders === [], 'PDO error не оставляет локов', $failures);

// --- RELEASE_LOCK failure ----------------------------------------------------
$registry = new LockRegistry();
$pdo = pdo($registry);
$pdo->releaseFails = true;
$guard = ExportGuard::fromEnvironment(env(), $pdo);
expectHttp(static fn() => $guard->run('requests.csv', 7, 10, static fn() => 'ok'),
    503, 'export_unavailable', 'release failure после успеха — 503', $failures);

$registry = new LockRegistry();
$pdo = pdo($registry);
$pdo->releaseFails = true;
$guard = ExportGuard::fromEnvironment(env(), $pdo);
try {
    $guard->run('requests.csv', 7, 10, static function (): void { throw new RuntimeException('primary'); });
    check(false, 'release failure не маскирует primary', $failures);
} catch (RuntimeException $exception) {
    check($exception->getMessage() === 'primary', 'release failure не маскирует primary', $failures);
}

// --- Route/email lifecycle coverage -----------------------------------------
$services = [
    'api/src/Requests/RequestService.php' => 'function export(',
    'api/src/Stocks/StocksService.php' => 'function export(',
    'api/src/Stocks/StocksService.php' => 'function exportWarehouses(',
    'api/src/Reports/ReportsService.php' => 'function export(',
    'api/src/Reports/MyReportService.php' => 'function export(',
    'api/src/Reports/ReportsService.php' => 'function warehousesExport(',
    'api/src/Reports/ReportsService.php' => 'function salesLeadsExport(',
];

foreach ($services as $file => $marker) {
    $source = (string) file_get_contents(__DIR__ . '/../../' . $file);
    $position = strpos($source, $marker);
    $chunk = $position === false ? '' : substr($source, $position, 5500);
    check(
        str_contains($chunk, 'ExportGuard::fromConfig')
        && str_contains($chunk, 'guard->run')
        && str_contains($chunk, 'TableExport::build')
        && str_contains($chunk, 'afterGenerate'),
        'весь lifecycle внутри guard: ' . $file . ' ' . $marker,
        $failures
    );
}

$controllers = [
    'api/src/Controllers/RequestController.php',
    'api/src/Controllers/StocksController.php',
    'api/src/Controllers/ReportController.php',
    'api/src/Controllers/MyReportController.php',
];

foreach ($controllers as $file) {
    $source = (string) file_get_contents(__DIR__ . '/../../' . $file);
    check(str_contains($source, 'afterGenerate') && str_contains($source, 'ExportMailer::send'),
        'email send внутри guard-колбэка: ' . $file, $failures);
}

// --- MyReport DB-level cap ---------------------------------------------------
$registry = new LockRegistry();
$fakePdo = pdo($registry);
$property = new ReflectionProperty(App\Core\Database::class, 'pdo');
$property->setValue(null, $fakePdo);
$myReports = new App\Repositories\MyReportRepository();
$myReports->exportRequests(1, '2026-01-01', '2026-01-31', [], 25);
$sql = implode(' ', $fakePdo->queries());
check(str_contains($sql, 'LIMIT 25'), 'MyReport requests соблюдает configured cap', $failures);

$fakePdo = pdo($registry);
$property->setValue(null, $fakePdo);
$myReports->exportItems(1, '2026-01-01', '2026-01-31', [], 20000);
$sql = implode(' ', $fakePdo->queries());
check(str_contains($sql, 'LIMIT 10000'), 'MyReport items не увеличивает существующий предел', $failures);

if ($failures !== []) {
    fwrite(STDERR, sprintf("\nПровалено проверок: %d\n", count($failures)));
    exit(1);
}

echo "\nВсе unit-проверки ExportGuard пройдены\n";
