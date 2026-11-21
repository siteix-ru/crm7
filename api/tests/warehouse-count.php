<?php

declare(strict_types=1);

require __DIR__ . '/../src/autoload.php';
require __DIR__ . '/export-test-config.php';

use App\Repositories\ReportRepository;

$keys = ['CRM_STOCK_TEST_DSN', 'CRM_STOCK_TEST_DB', 'CRM_STOCK_TEST_USER', 'CRM_STOCK_TEST_PASS', 'CRM_STOCK_TEST_ALLOW_HOST'];
$env = [];

foreach ($keys as $key) {
    $env[$key] = getenv($key);
}

if (getenv('CRM_STOCK_TEST_DSN') === false || getenv('CRM_STOCK_TEST_DB') === false) {
    echo "SKIP: задайте CRM_STOCK_TEST_DSN/CRM_STOCK_TEST_DB для теста warehouse count\n";
    exit(0);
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

$pdo = new PDO($cfg['dsn'], $cfg['user'], $cfg['pass'], [
    PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
    PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
    PDO::ATTR_EMULATE_PREPARES => false,
]);

$tables = ['request_items', 'requests', 'request_statuses', 'stocks'];
foreach ($tables as $table) {
    $exists = $pdo->query("SHOW TABLES LIKE '$table'")->fetchColumn();
    if ($exists !== false) {
        fwrite(STDERR, "REFUSE: таблица $table уже существует в тестовой БД\n");
        exit(1);
    }
}

$pdo->exec('CREATE TABLE stocks (ID int PRIMARY KEY, ACTIVE enum("Y","N"), STATUS enum("Y","N"), IN_REPORTS tinyint, SID char(50), NAME char(255)) ENGINE=InnoDB');
$pdo->exec('CREATE TABLE request_statuses (code varchar(32) PRIMARY KEY, title varchar(255), sort int, is_final tinyint, is_active tinyint) ENGINE=InnoDB');
$pdo->exec('CREATE TABLE requests (ID bigint PRIMARY KEY, client_id int, status_id varchar(32), created_at timestamp) ENGINE=InnoDB');
$pdo->exec('CREATE TABLE request_items (ID int AUTO_INCREMENT PRIMARY KEY, request_id int, warehouse_id int) ENGINE=InnoDB');

$pdo->exec("INSERT INTO stocks VALUES (1,'Y','Y',1,'s1','Warehouse 1'),(2,'N','Y',1,'s2','Hidden')");
$pdo->exec("INSERT INTO request_statuses VALUES ('new','New',0,0,1)");
$pdo->exec("INSERT INTO requests VALUES (1,1,'new','2026-01-02 00:00:00'),(2,1,'new','2026-01-02 00:00:00'),(3,1,'new','2026-01-02 00:00:00')");
$pdo->exec('INSERT INTO request_items (request_id,warehouse_id) VALUES (1,1),(2,NULL),(3,999)');

$failures = [];
$repo = new ReportRepository();
$property = new ReflectionProperty(App\Core\Database::class, 'pdo');
$property->setValue(null, $pdo);

$count = $repo->warehouseExportRowCount('', [], '2026-01-01', '2026-01-31');

// Ожидаем 4 уникальных warehouse_id: 1, NULL(0), 999, 2 (hidden участвует через request_items? нет —
// hidden не встречается в request_items, поэтому ожидаем 3).
if ($count === 3) {
    echo "ok   warehouseExportRowCount учитывает NULL и отсутствующий склад\n";
} else {
    echo "FAIL warehouseExportRowCount: ожидалось 3, получено $count\n";
    $failures[] = 'count';
}

foreach ($tables as $table) {
    $pdo->exec("DROP TABLE $table");
}

if ($failures !== []) {
    exit(1);
}
