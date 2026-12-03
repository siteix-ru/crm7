<?php

declare(strict_types=1);

require_once dirname(__DIR__) . '/src/autoload.php';

use App\Controllers\AdminMessengerController;
use App\Messaging\ChannelRegistry;
use App\Messaging\MaxProvider;
use App\Messaging\MessengerSettingsService;
use App\Messaging\TelegramProvider;

/**
 * Регрессия Stage 3.4.282: пустой реестр провайдеров по умолчанию.
 *
 * AdminMessengerController и MessengerSettingsService создавались с
 * `new ChannelRegistry([])`, поэтому `get($channel)` всегда возвращал null:
 * «Проверить соединение» отвечало `unknown_channel`, а «Установить webhook» —
 * `registered: false`, независимо от токена. Тесты с явным реестром этого
 * не замечали.
 */
function registryFail(string $message): void
{
    fwrite(STDERR, "GUARD FAIL: {$message}\n");
    exit(2);
}

function registryOk(string $message): void
{
    echo "ok - {$message}\n";
}

$default = ChannelRegistry::default();

if (!$default->get('max') instanceof MaxProvider) {
    registryFail('ChannelRegistry::default() не отдаёт провайдера MAX');
}
registryOk('реестр по умолчанию отдаёт MAX');

if (!$default->get('telegram') instanceof TelegramProvider) {
    registryFail('ChannelRegistry::default() не отдаёт провайдера Telegram');
}
registryOk('реестр по умолчанию отдаёт Telegram');

$serviceRegistry = new ReflectionProperty(MessengerSettingsService::class, 'registry');
$service = new MessengerSettingsService();
$resolved = $serviceRegistry->getValue($service);

if (!$resolved instanceof ChannelRegistry || !$resolved->get('max') instanceof MaxProvider) {
    registryFail('MessengerSettingsService по умолчанию не видит провайдера MAX');
}
registryOk('MessengerSettingsService по умолчанию видит провайдера MAX');

$controllerRegistry = new ReflectionProperty(AdminMessengerController::class, 'registry');
$controller = new AdminMessengerController();
$controllerResolved = $controllerRegistry->getValue($controller);

if (!$controllerResolved instanceof ChannelRegistry || !$controllerResolved->get('telegram') instanceof TelegramProvider) {
    registryFail('AdminMessengerController по умолчанию не видит провайдера Telegram');
}
registryOk('AdminMessengerController по умолчанию видит провайдера Telegram');

echo "messenger-registry-default: all checks passed\n";
