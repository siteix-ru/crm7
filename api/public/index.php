<?php

declare(strict_types=1);

use App\Controllers\AdminController;
use App\Controllers\AttachmentController;
use App\Controllers\AuditController;
use App\Controllers\AppSettingsController;
use App\Controllers\ChatController;
use App\Controllers\AuthController;
use App\Controllers\ClientController;
use App\Controllers\HealthController;
use App\Controllers\LegalController;
use App\Controllers\ModuleController;
use App\Controllers\ItemTypeController;
use App\Controllers\UnitsController;
use App\Controllers\ProfileController;
use App\Controllers\NotificationController;
use App\Controllers\AdminMessengerController;
use App\Controllers\MessengerLinkController;
use App\Controllers\MessengerWebhookController;
use App\Controllers\ReportController;
use App\Controllers\MyReportController;
use App\Controllers\ReportScheduleController;
use App\Controllers\RequestController;
use App\Controllers\RequestDraftController;
use App\Controllers\StocksController;
use App\Controllers\StockLotsController;
use App\Controllers\SubstitutionController;
use App\Controllers\UpdateController;
use App\Controllers\UserController;
use App\Controllers\UserFiltersController;
use App\Auth\AuthService;
use App\Core\Config;
use App\Core\Logger;
use App\Http\DemoModeGuard;
use App\Http\HttpException;
use App\Http\Request;
use App\Http\Response;
use App\Http\Router;
use App\Repositories\SettingsRepository;
use App\Support\Modules;

require __DIR__ . '/../src/autoload.php';

$root = dirname(__DIR__);

Config::load($root . '/config/.env');

date_default_timezone_set((string) Config::get('APP_TIMEZONE', 'Europe/Moscow'));

$allowedOrigins = array_filter(array_map('trim', explode(',', (string) Config::get('CORS_ORIGIN', ''))));
$origin = (string) ($_SERVER['HTTP_ORIGIN'] ?? '');

if ($origin !== '' && in_array($origin, $allowedOrigins, true)) {
    header('Access-Control-Allow-Origin: ' . $origin);
    header('Vary: Origin');
    header('Access-Control-Allow-Headers: Content-Type, Authorization');
    header('Access-Control-Allow-Methods: GET, POST, PATCH, PUT, DELETE, OPTIONS');
    header('Access-Control-Max-Age: 600');
}

if (($_SERVER['REQUEST_METHOD'] ?? '') === 'OPTIONS') {
    http_response_code(204);
    exit;
}

$request = Request::fromGlobals();

$basePath = rtrim((string) Config::get('API_BASE_PATH', ''), '/');

if ($basePath !== '' && str_starts_with($request->path, $basePath)) {
    $request = $request->withPath(substr($request->path, strlen($basePath)) ?: '/');
}

// Демо-защита инфраструктурных операций: до maintenance и до dispatch роутера.
DemoModeGuard::enforce($request);

$updateDir = rtrim((string) Config::get('CRM7_UPDATE_DIR', ''), '/');
$maintenanceFile = $updateDir !== '' ? $updateDir . '/maintenance' : '';
$maintenance = $maintenanceFile !== ''
    && is_file($maintenanceFile)
    && time() - (int) filemtime($maintenanceFile) < 3600;

if ($maintenance) {
    $path = $request->path;
    $allowed = in_array($path, ['/health', '/auth/login', '/auth/logout', '/auth/me', '/settings/app', '/settings/public'], true)
        || str_starts_with($path, '/admin/update/')
        || str_starts_with($path, '/webhooks/');

    if (!$allowed) {
        $authorized = false;

        try {
            $maintenanceAuth = new AuthService();
            [$maintenanceUser] = $maintenanceAuth->authenticate($request->bearerToken());
            $maintenanceCapabilities = $maintenanceAuth->capabilitiesFor($maintenanceUser);
            $authorized = in_array('roles.manage', $maintenanceCapabilities, true);
        } catch (Throwable) {
            $authorized = false;
        }

        if (!$authorized) {
            Response::error(
                'maintenance',
                'Идут технические работы. Попробуйте через несколько минут.',
                503
            )->send();
            exit;
        }
    }
}

// Отключённые модули: пути блокируются по реестру модулей (App\Support\Modules).
$moduleSettings = new SettingsRepository();
$moduleGuards = Modules::guards(
    static fn (string $setting): bool => $moduleSettings->moduleEnabled($setting)
);

foreach ($moduleGuards as $guard) {
    if (preg_match($guard, $request->path) === 1) {
        Response::error('module_disabled', 'Модуль отключён', 403)->send();
        exit;
    }
}

$router = new Router();
$auth = new AuthController();
$health = new HealthController();
$appSettings = new AppSettingsController();
$requests = new RequestController();
$requestDrafts = new RequestDraftController();
$clients = new ClientController();
$users = new UserController();
$userFilters = new UserFiltersController();
$attachments = new AttachmentController();
$notifications = new NotificationController();
$messengerSettings = new AdminMessengerController();
$messengerLinks = new MessengerLinkController();
$messengerWebhooks = new MessengerWebhookController();
$admin = new AdminController();
$modules = new ModuleController();
$itemTypes = new ItemTypeController();
$units = new UnitsController();
$reports = new ReportController();
$myReports = new MyReportController();
$reportSchedules = new ReportScheduleController();
$substitutions = new SubstitutionController();
$update = new UpdateController();
$chat = new ChatController();
$stocks = new StocksController();
$stockLots = new StockLotsController();
$audit = new AuditController();
$legal = new LegalController();
$profile = new ProfileController();

$router->get('/health', [$health, 'index']);
$router->get('/settings/app', [$appSettings, 'index']);
$router->get('/settings/public', [$appSettings, 'publicSettings']);
$router->get('/price-types', [$appSettings, 'priceTypes']);
$router->get('/item-groups', [$appSettings, 'itemGroups']);
$router->post('/auth/login', [$auth, 'login']);
$router->post('/auth/register', [$auth, 'register']);
$router->get('/legal/{code}', [$legal, 'show']);

$router->patch('/profile', [$profile, 'update']);
$router->post('/profile/avatar', [$profile, 'uploadAvatar']);
$router->delete('/profile/avatar', [$profile, 'deleteAvatar']);
$router->get('/users/{id}/avatar', [$profile, 'avatar']);
$router->get('/users/{id}/profile', [$profile, 'show']);
$router->get('/preferences/filters', [$userFilters, 'index']);
$router->put('/preferences/filters/{key}', [$userFilters, 'save']);
$router->delete('/preferences/filters/{key}', [$userFilters, 'remove']);
$router->post('/auth/logout', [$auth, 'logout']);
$router->post('/auth/logout-others', [$auth, 'logoutOthers']);
$router->post('/auth/logout-all', [$auth, 'logoutAll']);
$router->get('/auth/me', [$auth, 'me']);
$router->post('/auth/password/change', [$auth, 'changePassword']);
$router->post('/auth/password/reset-request', [$auth, 'requestReset']);
$router->post('/auth/password/reset', [$auth, 'resetPassword']);

$router->get('/request-statuses', [$requests, 'statuses']);
$router->get('/activity-types', [$requests, 'activityTypes']);
$router->get('/requests/summary', [$requests, 'summary']);
$router->get('/requests/filters', [$requests, 'filters']);
$router->get('/requests', [$requests, 'index']);
$router->post('/requests', [$requests, 'create']);
$router->post('/requests/price-preview', [$requests, 'preview']);
$router->get('/requests/{id}', [$requests, 'show']);
$router->post('/requests/{id}/transition', [$requests, 'transition']);
$router->post('/requests/{id}/items', [$requests, 'items']);
$router->post('/requests/{id}/edit', [$requests, 'edit']);
$router->post('/requests/{id}/meta', [$requests, 'meta']);
$router->get('/request-drafts', [$requestDrafts, 'index']);
$router->post('/request-drafts', [$requestDrafts, 'create']);
$router->get('/request-drafts/{id}', [$requestDrafts, 'show']);
$router->patch('/request-drafts/{id}', [$requestDrafts, 'update']);
$router->delete('/request-drafts/{id}', [$requestDrafts, 'remove']);
$router->post('/requests/{id}/claim', [$requests, 'claim']);
$router->post('/requests/{id}/assign', [$requests, 'assign']);
$router->post('/requests/{id}/comments', [$requests, 'comment']);
$router->post('/requests/{id}/activities', [$requests, 'activity']);

$router->get('/requests/{id}/attachments', [$attachments, 'index']);
$router->post('/requests/{id}/attachments', [$attachments, 'upload']);
$router->get('/attachments/{id}', [$attachments, 'download']);
$router->delete('/attachments/{id}', [$attachments, 'remove']);

$router->get('/notifications/count', [$notifications, 'count']);
$router->get('/notifications', [$notifications, 'index']);
$router->post('/notifications/read', [$notifications, 'read']);
$router->get('/notification-settings', [$notifications, 'settings']);
$router->put('/notification-settings', [$notifications, 'saveSettings']);

// Stage 3.4.282: messenger administration, personal links and public webhooks.
$router->get('/admin/messengers', [$messengerSettings, 'index']);
$router->put('/admin/messengers/{channel}', [$messengerSettings, 'save']);
$router->post('/admin/messengers/{channel}/check', [$messengerSettings, 'check']);
$router->post('/admin/messengers/{channel}/webhook', [$messengerSettings, 'setupWebhook']);
$router->delete('/admin/messengers/{channel}/token', [$messengerSettings, 'deleteToken']);
$router->get('/messengers/links', [$messengerLinks, 'index']);
$router->post('/messengers/{channel}/bind', [$messengerLinks, 'bindStart']);
$router->delete('/messengers/{channel}/link', [$messengerLinks, 'unlink']);
$router->post('/webhooks/max', [$messengerWebhooks, 'max']);
$router->post('/webhooks/telegram', [$messengerWebhooks, 'telegram']);

$router->get('/admin/settings/email', [$admin, 'emailSettings']);
$router->post('/admin/settings/email', [$admin, 'saveEmailSettings']);
$router->post('/admin/settings/email/test', [$admin, 'testEmail']);
$router->get('/admin/settings/database', [$admin, 'databaseSettings']);
$router->post('/admin/settings/database', [$admin, 'saveDatabaseSettings']);
$router->post('/admin/settings/database/test', [$admin, 'testDatabaseSettings']);
$router->get('/admin/templates', [$admin, 'templates']);
$router->post('/admin/templates/{code}', [$admin, 'saveTemplate']);
$router->get('/admin/queue', [$admin, 'queue']);
$router->delete('/admin/queue', [$admin, 'clearQueue']);
$router->get('/admin/settings/system', [$admin, 'systemSettings']);
$router->post('/admin/settings/system', [$admin, 'saveSystemSettings']);
$router->get('/admin/update/check', [$update, 'check']);
$router->post('/admin/update/apply', [$update, 'apply']);
$router->get('/admin/update/status', [$update, 'status']);
$router->get('/admin/modules', [$modules, 'index']);
$router->post('/admin/modules', [$modules, 'save']);
$router->get('/admin/item-types', [$itemTypes, 'index']);
$router->get('/admin/item-types/{id}', [$itemTypes, 'show']);
$router->get('/admin/item-types/{id}/items', [$itemTypes, 'items']);
$router->post('/admin/item-types', [$itemTypes, 'create']);
$router->patch('/admin/item-types/{id}', [$itemTypes, 'update']);
$router->delete('/admin/item-types/{id}', [$itemTypes, 'delete']);
$router->get('/admin/price-types', [$admin, 'priceTypes']);
$router->post('/admin/price-types', [$admin, 'createPriceType']);
$router->patch('/admin/price-types/{id}', [$admin, 'updatePriceType']);
$router->delete('/admin/price-types/{id}', [$admin, 'deletePriceType']);
$router->get('/admin/item-groups', [$admin, 'itemGroups']);
$router->get('/admin/item-groups/{id}/items', [$admin, 'itemGroupItems']);
$router->get('/admin/search-log', [$admin, 'searchLog']);
$router->post('/admin/item-groups', [$admin, 'createItemGroup']);
$router->patch('/admin/item-groups/{id}', [$admin, 'updateItemGroup']);
$router->delete('/admin/item-groups/{id}', [$admin, 'deleteItemGroup']);

$router->get('/reports/my/summary', [$myReports, 'summary']);
$router->get('/reports/my/export', [$myReports, 'export']);
$router->get('/reports/summary', [$reports, 'summary']);
$router->get('/reports/sales-leads', [$reports, 'salesLeads']);
$router->get('/reports/sales-leads/export', [$reports, 'salesLeadsExport']);
$router->get('/reports/warehouses', [$reports, 'warehouses']);
$router->get('/reports/warehouses/export', [$reports, 'warehousesExport']);
$router->get('/reports/export', [$reports, 'export']);

$router->get('/admin/report-schedules', [$reportSchedules, 'index']);
$router->post('/admin/report-schedules', [$reportSchedules, 'create']);
$router->post('/admin/report-schedules/{id}', [$reportSchedules, 'update']);
$router->delete('/admin/report-schedules/{id}', [$reportSchedules, 'remove']);
$router->post('/admin/report-schedules/{id}/send', [$reportSchedules, 'send']);

$router->get('/chat/threads', [$chat, 'index']);
$router->post('/chat/threads', [$chat, 'start']);
$router->get('/chat/unread', [$chat, 'unread']);
$router->get('/chat/quick-replies', [$chat, 'quickReplies']);
$router->get('/chat/threads/{id}/messages', [$chat, 'messages']);
$router->post('/chat/threads/{id}/messages', [$chat, 'post']);
$router->post('/chat/threads/{id}/read', [$chat, 'read']);
$router->post('/chat/threads/{id}/attachments', [$chat, 'uploadAttachment']);
$router->get('/chat/attachments/{id}', [$chat, 'downloadAttachment']);
$router->patch('/chat/messages/{id}', [$chat, 'editMessage']);
$router->delete('/chat/messages/{id}', [$chat, 'deleteMessage']);
$router->delete('/chat/attachments/{id}', [$chat, 'deleteAttachment']);

$router->get('/units', [$units, 'index']);
$router->get('/stocks/warehouses', [$stocks, 'warehouses']);
$router->get('/stocks/item-types', [$stocks, 'itemTypes']);
$router->get('/stocks/nomenclature', [$stocks, 'nomenclature']);
$router->get('/stocks/levels', [$stocks, 'levels']);
$router->get('/stocks/levels/{itemId}', [$stocks, 'level']);
$router->get('/stocks/search-counts', [$stocks, 'searchCounts']);
$router->get('/stocks/export', [$stocks, 'export']);
$router->post('/stocks/import', [$stocks, 'import']);
$router->get('/stocks/import/history', [$stocks, 'history']);
$router->post('/stocks/{id}/items', [$stocks, 'createItem']);
$router->patch('/stocks/levels/{itemId}', [$stocks, 'updateItem']);
$router->patch('/stocks/{id}', [$stocks, 'rename']);
$router->post('/stocks/levels/{itemId}/photos', [$stocks, 'uploadPhoto']);
$router->post('/stocks/levels/{itemId}/activate', [$stocks, 'activate']);
$router->post('/stocks/levels/{itemId}/deactivate', [$stocks, 'deactivate']);
$router->delete('/stocks/levels/{itemId}', [$stocks, 'deleteItem']);
$router->delete('/stocks/photos/{id}', [$stocks, 'deletePhoto']);
$router->get('/stocks/photos/{id}', [$stocks, 'photo']);
$router->get('/stocks/warehouses/{id}', [$stocks, 'warehouseCard']);
$router->post('/stocks/warehouses', [$stocks, 'createWarehouse']);
$router->patch('/stocks/warehouses/{id}', [$stocks, 'updateWarehouse']);
$router->delete('/stocks/warehouses/{id}', [$stocks, 'deleteWarehouse']);
$router->get('/stocks/warehouses/{id}/access', [$stocks, 'warehouseAccess']);
$router->get('/stocks/warehouses/{id}/candidates', [$stocks, 'warehouseCandidates']);
$router->post('/stocks/warehouses/{id}/access', [$stocks, 'addWarehouseUser']);
$router->delete('/stocks/warehouses/{id}/access/{userSid}', [$stocks, 'removeWarehouseUser']);

// Lot routes are registered before the generic /stocks/{id} and /requests/{id}
// routes so a literal "lots" segment is never captured as an id.
$router->get('/stocks/lots', [$stockLots, 'lots']);
$router->post('/stocks/lots/receive', [$stockLots, 'receive']);
$router->post('/stocks/lots/convert', [$stockLots, 'convert']);
$router->get('/requests/{id}/lots', [$stockLots, 'requestLots']);
$router->post('/requests/{id}/lots/issue', [$stockLots, 'issue']);
$router->post('/stocks/lot-issues/{id}/reversal', [$stockLots, 'reversal']);

$router->get('/admin/legal', [$legal, 'index']);
$router->post('/admin/legal/{code}', [$legal, 'save']);

$router->get('/admin/audit', [$audit, 'index']);
$router->get('/admin/audit/actions', [$audit, 'actions']);

$router->get('/substitutions', [$substitutions, 'index']);
$router->post('/substitutions', [$substitutions, 'create']);
$router->patch('/substitutions/{id}', [$substitutions, 'update']);
$router->delete('/substitutions/{id}', [$substitutions, 'end']);

$router->get('/clients', [$clients, 'index']);
$router->post('/clients', [$clients, 'create']);
$router->get('/clients/facets', [$clients, 'facets']);
$router->get('/clients/pending', [$clients, 'pending']);
$router->get('/clients/{id}', [$clients, 'show']);
$router->get('/clients/{id}/history', [$clients, 'history']);
$router->get('/clients/{id}/interests', [$clients, 'interests']);
$router->post('/clients/{id}/activate', [$clients, 'activate']);
$router->post('/clients/{id}/reject', [$clients, 'reject']);
$router->post('/clients/{id}/block', [$clients, 'block']);
$router->post('/clients/{id}/unblock', [$clients, 'unblock']);
$router->post('/clients/{id}/avatar', [$clients, 'uploadAvatar']);
$router->delete('/clients/{id}/avatar', [$clients, 'deleteAvatar']);
$router->patch('/clients/{id}', [$clients, 'update']);
$router->patch('/clients/{id}/login', [$clients, 'changeLogin']);
$router->post('/clients/{id}/reset-password', [$clients, 'resetPassword']);
$router->post('/clients/{id}/reset-password-email', [$clients, 'sendPasswordReset']);
$router->post('/clients/{id}/revoke-sessions', [$clients, 'revokeSessions']);
$router->post('/clients/{id}/claim', [$clients, 'claim']);
$router->post('/clients/{id}/assign', [$clients, 'assign']);
$router->post('/clients/{id}/transfer', [$clients, 'transfer']);
$router->post('/client-transfers/{id}/accept', [$clients, 'acceptTransfer']);
$router->post('/client-transfers/{id}/decline', [$clients, 'declineTransfer']);
$router->post('/client-transfers/{id}/cancel', [$clients, 'cancelTransfer']);
$router->get('/managers', [$users, 'managers']);
$router->get('/users', [$users, 'index']);
$router->post('/users', [$users, 'create']);
$router->get('/users/facets', [$users, 'facets']);
$router->get('/users/{id}', [$users, 'show']);
$router->get('/users/{id}/history', [$users, 'history']);
$router->get('/users/{id}/clients', [$users, 'clients']);
$router->patch('/users/{id}', [$users, 'update']);
$router->get('/users/{id}/conversion', [$users, 'conversion']);
$router->post('/users/{id}/convert', [$users, 'convert']);
$router->post('/users/{id}/block', [$users, 'block']);
$router->post('/users/{id}/unblock', [$users, 'unblock']);
$router->patch('/users/{id}/login', [$users, 'changeLogin']);
$router->post('/users/{id}/send-credentials', [$users, 'sendCredentials']);
$router->post('/users/{id}/reset-password', [$users, 'resetPassword']);
$router->post('/users/{id}/revoke-sessions', [$users, 'revokeSessions']);
$router->put('/users/{id}/price-types', [$users, 'setPriceTypes']);
$router->get('/roles', [$users, 'roles']);
$router->post('/roles/{level}', [$users, 'saveRole']);

try {
    $response = $router->dispatch($request);
} catch (HttpException $exception) {
    $response = Response::error($exception->errorCode, $exception->getMessage(), $exception->status);
} catch (Throwable $exception) {
    Logger::error('Unhandled exception', [
        'message' => $exception->getMessage(),
        'file' => $exception->getFile(),
        'line' => $exception->getLine(),
    ]);

    $message = Config::get('APP_ENV', 'prod') === 'dev'
        ? $exception->getMessage()
        : 'Внутренняя ошибка сервера';

    $response = Response::error('server_error', $message, 500);
}

$response->send();

