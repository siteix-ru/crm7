<?php

declare(strict_types=1);

require __DIR__ . '/../src/autoload.php';

use App\Chat\ChatService;
use App\Http\HttpException;
use App\Modules\ModuleService;

$failures = [];

function check(bool $condition, string $name, array &$failures): void
{
    if ($condition) {
        echo "ok   $name\n";

        return;
    }

    echo "FAIL $name\n";
    $failures[] = $name;
}

function codeOf(callable $call): ?string
{
    try {
        $call();

        return null;
    } catch (HttpException $e) {
        return (string) $e->status;
    }
}

$user = ['ID' => 42, 'LEVEL' => 10];
$own = ['user_id' => 42, 'created_at' => date('Y-m-d H:i:s')];
$foreign = ['user_id' => 7, 'created_at' => date('Y-m-d H:i:s')];

// Время проверяется в SQL; здесь проверяем только владельца.
$service = (new ReflectionClass(ChatService::class))->newInstanceWithoutConstructor();
$assert = static fn (array $row): callable => static fn () => (new ReflectionMethod(
    ChatService::class,
    'assertOwner'
))->invoke($service, $row, $user);

check(codeOf($assert($own)) === null, 'своё сообщение доступно владельцу', $failures);
check(codeOf($assert($foreign)) === '403', 'чужое сообщение запрещено', $failures);

$registryReflection = new ReflectionClass(ModuleService::class);
$registryConstant = $registryReflection->getReflectionConstant('SETTINGS');
$registry = $registryConstant === false ? [] : (array) $registryConstant->getValue();
$definition = $registry['chat']['chat.edit_window_minutes'] ?? [];

check(
    ($definition['type'] ?? '') === 'int'
    && ($definition['default'] ?? null) === 15
    && ($definition['min'] ?? null) === 0
    && ($definition['max'] ?? null) === 1440,
    'настройка chat.edit_window_minutes зарегистрирована',
    $failures
);

$readSettings = $registryReflection->getMethod('readModuleSettings');
$module = new ModuleService();
$values = $readSettings->invoke($module, 'chat', ['chat.edit_window_minutes' => 5000]);
check(($values['chat.edit_window_minutes'] ?? null) === '1440', 'окно ограничено максимумом', $failures);
$values = $readSettings->invoke($module, 'chat', ['chat.edit_window_minutes' => -1]);
check(($values['chat.edit_window_minutes'] ?? null) === '0', 'окно ограничено минимумом', $failures);

if ($failures !== []) {
    fwrite(STDERR, 'Failed: ' . implode(', ', $failures) . "\n");
    exit(1);
}

echo "chat edit/delete policy ok\n";
