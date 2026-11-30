<?php

declare(strict_types=1);

namespace App\Controllers;

use App\Clients\ClientManagerService;
use App\Clients\ClientProvisioningService;
use App\Clients\ClientService;
use App\Http\HttpException;
use App\Http\Request;
use App\Http\Response;
use App\Repositories\SettingsRepository;
use App\Repositories\UserHistoryRepository;
use App\Repositories\UserRepository;

final class ClientController extends ApiController
{
    public function __construct(
        private readonly UserRepository $users = new UserRepository(),
        private readonly ClientService $service = new ClientService(),
        private readonly ClientManagerService $managers = new ClientManagerService(),
        private readonly UserHistoryRepository $history = new UserHistoryRepository(),
        private readonly ClientProvisioningService $provisioning = new ClientProvisioningService(),
        private readonly SettingsRepository $settings = new SettingsRepository()
    ) {
        parent::__construct();
    }

    public function create(Request $request): Response
    {
        [$user, $capabilities] = $this->context($request);
        $this->requireClientsModule();

        $result = $this->provisioning->createManual($request->bodyAll(), $user, $capabilities);

        $this->audit($request, $user, 'client.create', 'user', (int) $result['id'], [
            'name' => (string) ($result['name'] ?? ''),
            'login' => (string) ($result['login'] ?? ''),
            'manager_id' => $result['manager']['id'] ?? null,
            'price_type_ids' => array_map(
                static fn (array $type): int => (int) $type['id'],
                $result['price_types'] ?? []
            ),
        ]);

        return Response::ok($result, 201);
    }

    public function pending(Request $request): Response
    {
        [, $capabilities] = $this->context($request);

        return Response::ok($this->service->pending($capabilities));
    }

    public function activate(Request $request, array $params): Response
    {
        [$user, $capabilities] = $this->context($request);

        $result = $this->service->activate(
            $user,
            $capabilities,
            (int) ($params['id'] ?? 0),
            (string) $request->input('comment', '')
        );

        $this->audit($request, $user, 'client.activate', 'user', (int) ($params['id'] ?? 0), [
            'name' => $result['name'] ?? '',
        ]);

        return Response::ok($result);
    }

    public function reject(Request $request, array $params): Response
    {
        [$user, $capabilities] = $this->context($request);

        $result = $this->service->reject(
            $user,
            $capabilities,
            (int) ($params['id'] ?? 0),
            (string) $request->input('comment', '')
        );

        $this->audit($request, $user, 'client.reject', 'user', (int) ($params['id'] ?? 0), [
            'name' => $result['name'] ?? '',
            'comment' => (string) $request->input('comment', ''),
        ]);

        return Response::ok($result);
    }

    public function show(Request $request, array $params): Response
    {
        [$user, $capabilities] = $this->context($request);

        return Response::ok($this->service->card($user, $capabilities, (int) ($params['id'] ?? 0)));
    }

    public function history(Request $request, array $params): Response
    {
        [$user, $capabilities] = $this->context($request);
        $this->requireClientsModule();

        return Response::ok($this->service->history($user, $capabilities, (int) ($params['id'] ?? 0)));
    }

    public function interests(Request $request, array $params): Response
    {
        [$user, $capabilities] = $this->context($request);
        $this->requireClientsModule();

        $sort = trim($request->queryParam('sort'));
        $sortTerms = array_values(array_filter(
            array_map('trim', explode(',', $sort)),
            static fn (string $term): bool => preg_match(
                '/^(qty|orders|last|name|warehouse)_(asc|desc)$/',
                $term
            ) === 1
        ));
        $query = $request->queryAll();
        $warehousesRaw = $query['warehouses'] ?? [];
        $warehouses = is_array($warehousesRaw)
            ? $warehousesRaw
            : explode(',', (string) $warehousesRaw);

        return Response::ok($this->service->interests($user, $capabilities, (int) ($params['id'] ?? 0), [
            'q' => trim($request->queryParam('q')),
            'sort' => $sortTerms !== [] ? implode(',', $sortTerms) : 'qty_desc',
            'warehouses' => $warehouses,
            'from' => trim((string) $request->queryParam('from', '')),
            'to' => trim((string) $request->queryParam('to', '')),
            'page' => (int) $request->queryParam('page', '1'),
            'per_page' => (int) $request->queryParam('per_page', '20'),
        ]));
    }

    public function block(Request $request, array $params): Response
    {
        [$user, $capabilities] = $this->context($request);
        $clientId = (int) ($params['id'] ?? 0);

        $result = $this->service->setBlocked(
            $user,
            $capabilities,
            $clientId,
            true,
            trim((string) $request->input('comment', ''))
        );

        $this->audit($request, $user, 'client.block', 'user', $clientId, []);

        return Response::ok($result);
    }

    public function unblock(Request $request, array $params): Response
    {
        [$user, $capabilities] = $this->context($request);
        $clientId = (int) ($params['id'] ?? 0);

        $result = $this->service->setBlocked(
            $user,
            $capabilities,
            $clientId,
            false,
            trim((string) $request->input('comment', ''))
        );

        $this->audit($request, $user, 'client.unblock', 'user', $clientId, []);

        return Response::ok($result);
    }

    public function update(Request $request, array $params): Response
    {
        [$user, $capabilities] = $this->context($request);
        $this->requireClientsModule();
        $clientId = (int) ($params['id'] ?? 0);

        $result = $this->service->updateContacts($user, $capabilities, $clientId, $request->bodyAll());

        $this->audit($request, $user, 'client.update', 'user', $clientId, []);

        return Response::ok($result);
    }

    public function uploadAvatar(Request $request, array $params): Response
    {
        [$user, $capabilities] = $this->context($request);
        $this->requireClientsModule();
        $clientId = (int) ($params['id'] ?? 0);

        $result = $this->service->uploadAvatar($user, $capabilities, $clientId, $_FILES['file'] ?? []);

        $this->audit($request, $user, 'client.avatar_upload', 'user', $clientId, []);

        return Response::ok($result);
    }

    public function deleteAvatar(Request $request, array $params): Response
    {
        [$user, $capabilities] = $this->context($request);
        $this->requireClientsModule();
        $clientId = (int) ($params['id'] ?? 0);

        $result = $this->service->deleteAvatar($user, $capabilities, $clientId);

        $this->audit($request, $user, 'client.avatar_delete', 'user', $clientId, []);

        return Response::ok($result);
    }

    public function changeLogin(Request $request, array $params): Response
    {
        [$user, $capabilities] = $this->context($request);
        $clientId = (int) ($params['id'] ?? 0);

        $result = $this->service->changeLogin(
            $user,
            $capabilities,
            $clientId,
            (string) $request->input('login', '')
        );

        if (($result['changed'] ?? false) === true) {
            $this->audit($request, $user, 'client.login_changed', 'user', $clientId, [
                'login' => $result['login'],
            ]);
        }

        return Response::ok($result);
    }

    public function resetPassword(Request $request, array $params): Response
    {
        [$user, $capabilities] = $this->context($request);
        $clientId = (int) ($params['id'] ?? 0);

        $result = $this->service->resetPassword($user, $capabilities, $clientId);

        $this->audit($request, $user, 'client.password_reset', 'user', $clientId, ['channel' => 'show']);

        return Response::ok($result);
    }

    public function revokeSessions(Request $request, array $params): Response
    {
        [$user, $capabilities] = $this->context($request);
        $clientId = (int) ($params['id'] ?? 0);
        $result = $this->service->revokeSessions($user, $capabilities, $clientId);

        $this->audit($request, $user, 'client.revoke_sessions', 'user', $clientId);

        return Response::ok($result);
    }

    public function sendPasswordReset(Request $request, array $params): Response
    {
        [$user, $capabilities] = $this->context($request);
        $this->requireMailRecovery($capabilities);
        $clientId = (int) ($params['id'] ?? 0);

        $result = $this->service->sendPasswordResetLink($user, $capabilities, $clientId);

        $this->audit($request, $user, 'client.password_reset', 'user', $clientId, ['channel' => 'email']);

        return Response::ok($result);
    }

    public function claim(Request $request, array $params): Response
    {
        [$user, $capabilities] = $this->context($request);
        $clientId = (int) ($params['id'] ?? 0);

        $result = $this->managers->claim($user, $capabilities, $clientId);

        $this->audit($request, $user, 'client.claim', 'user', $clientId, []);

        return Response::ok($result);
    }

    public function assign(Request $request, array $params): Response
    {
        [$user, $capabilities] = $this->context($request);
        $clientId = (int) ($params['id'] ?? 0);
        $managerId = $request->input('manager_id', null);
        $managerId = $managerId !== null && $managerId !== '' ? (int) $managerId : null;

        $result = $this->managers->assign(
            $user,
            $capabilities,
            $clientId,
            $managerId,
            trim((string) $request->input('comment', ''))
        );

        $this->audit($request, $user, 'client.assign', 'user', $clientId, ['manager_id' => $managerId]);

        return Response::ok($result);
    }

    public function transfer(Request $request, array $params): Response
    {
        [$user, $capabilities] = $this->context($request);
        $clientId = (int) ($params['id'] ?? 0);
        $toManager = $request->input('to_manager_id', null);
        $toManagerId = $toManager !== null && $toManager !== '' ? (int) $toManager : null;

        $result = $this->managers->transfer(
            $user,
            $capabilities,
            $clientId,
            $toManagerId,
            $request->input('date_from', null) !== null ? (string) $request->input('date_from') : null,
            $request->input('date_to', null) !== null ? (string) $request->input('date_to') : null,
            trim((string) $request->input('comment', ''))
        );

        $this->audit($request, $user, 'client.transfer', 'user', $clientId, [
            'to_manager_id' => $toManagerId,
            'date_from' => (string) $request->input('date_from', ''),
            'date_to' => (string) $request->input('date_to', ''),
        ]);

        return Response::ok($result);
    }

    public function acceptTransfer(Request $request, array $params): Response
    {
        [$user] = $this->context($request);
        $transferId = (int) ($params['id'] ?? 0);

        $result = $this->managers->accept($user, $transferId);

        $this->audit($request, $user, 'client.transfer.accept', 'user', (int) ($result['id'] ?? 0), [
            'transfer_id' => $transferId,
        ]);

        return Response::ok($result);
    }

    public function declineTransfer(Request $request, array $params): Response
    {
        [$user] = $this->context($request);
        $transferId = (int) ($params['id'] ?? 0);

        $result = $this->managers->decline($user, $transferId);

        $this->audit($request, $user, 'client.transfer.decline', 'user', (int) ($result['id'] ?? 0), [
            'transfer_id' => $transferId,
        ]);

        return Response::ok($result);
    }

    public function cancelTransfer(Request $request, array $params): Response
    {
        [$user, $capabilities] = $this->context($request);
        $transferId = (int) ($params['id'] ?? 0);

        $result = $this->managers->cancel($user, $capabilities, $transferId);

        $this->audit($request, $user, 'client.transfer.cancel', 'user', (int) ($result['id'] ?? 0), [
            'transfer_id' => $transferId,
        ]);

        return Response::ok($result);
    }

    public function facets(Request $request): Response
    {
        [$user] = $this->context($request);

        // Политика 3.4.1: список клиентов доступен всем сотрудникам.
        // clients.view.own/all не ограничивают просмотр.
        if ((int) $user['LEVEL'] < 10) {
            throw new HttpException(403, 'forbidden', 'Нет доступа к списку клиентов');
        }

        return Response::ok($this->users->listClientFacets());
    }

    public function index(Request $request): Response
    {
        [$user] = $this->context($request);

        // Политика 3.4.1: список клиентов доступен всем сотрудникам.
        // clients.view.own/all не ограничивают просмотр.
        if ((int) $user['LEVEL'] < 10) {
            throw new HttpException(403, 'forbidden', 'Нет доступа к списку клиентов');
        }

        $query = trim($request->queryParam('q'));
        $page = max(1, (int) $request->queryParam('page', '1'));
        $perPage = (int) $request->queryParam('per_page', '20');
        $perPage = $perPage <= 0 ? 0 : max(10, min(100, $perPage));

        $state = trim($request->queryParam('state'));
        $from = trim($request->queryParam('from'));
        $to = trim($request->queryParam('to'));
        $sort = $this->clientSort(trim($request->queryParam('sort')));
        $managerFilter = trim($request->queryParam('manager'));

        $filters = [
            'state' => $this->clientStates($state),
            'managers' => $this->clientManagers(trim($request->queryParam('managers'))),
            'cities' => $this->clientCities(trim($request->queryParam('cities'))),
            'from' => preg_match('/^\d{4}-\d{2}-\d{2}$/', $from) === 1 ? $from : '',
            'to' => preg_match('/^\d{4}-\d{2}-\d{2}$/', $to) === 1 ? $to : '',
            'manager' => in_array($managerFilter, ['mine', 'none'], true) ? $managerFilter : '',
            'manager_id' => (int) $user['ID'],
            'sort' => $sort,
        ];

        $clients = $this->users->listClients($query, $perPage, ($page - 1) * $perPage, $filters);
        $total = $this->users->countClients($query, $filters);
        $incoming = $this->managers->pendingForManager((int) $user['ID']);
        $incomingMap = [];

        foreach ($incoming as $transfer) {
            $incomingMap[(int) $transfer['client_id']] = $transfer;
        }

        $items = array_map(static function (array $row) use ($incomingMap): array {
            $managerId = $row['manager_id'] !== null ? (int) $row['manager_id'] : null;
            $transfer = $incomingMap[(int) $row['id']] ?? null;

            return [
                'id' => (int) $row['id'],
                'login' => (string) $row['login'],
                'name' => (string) $row['name'],
                'email' => (string) ($row['email'] ?? ''),
                'phone' => (string) ($row['phone'] ?? ''),
                'company' => (string) ($row['company'] ?? ''),
                'client_type' => (string) ($row['client_type'] ?? 'individual'),
                'inn' => (string) ($row['inn'] ?? ''),
                'position' => (string) ($row['position'] ?? ''),
                'city' => (string) ($row['city'] ?? ''),
                'address' => (string) ($row['address'] ?? ''),
                'active' => ($row['active'] ?? 'N') === 'Y',
                'reg_state' => (string) ($row['reg_state'] ?? 'active'),
                'registered_at' => (string) ($row['registered_at'] ?? ''),
                'requests_total' => (int) ($row['requests_total'] ?? 0),
                'manager' => $managerId !== null
                    ? ['id' => $managerId, 'name' => (string) ($row['manager_name'] ?? '')]
                    : null,
                'transfer_to_me' => $transfer !== null
                    ? [
                        'id' => (int) $transfer['id'],
                        'from_name' => (string) ($transfer['from'] !== null ? $transfer['from']['name'] : ''),
                        'date_from' => $transfer['date_from'],
                        'date_to' => $transfer['date_to'],
                    ]
                    : null,
            ];
        }, $clients);

        return Response::ok([
            'items' => $items,
            'total' => $total,
            'page' => $page,
            'per_page' => $perPage,
        ]);
    }

    /**
     * Статусы: «active,pending,...» (только допустимые, без дублей).
     *
     * @return array<int, string>
     */
    private function clientStates(string $state): array
    {
        $allowed = ['active', 'pending', 'blocked'];
        $parts = [];
        $seen = [];

        foreach (explode(',', $state) as $value) {
            $value = trim($value);

            if ($value === '' || !in_array($value, $allowed, true) || isset($seen[$value])) {
                continue;
            }

            $seen[$value] = true;
            $parts[] = $value;
        }

        return $parts;
    }

    /**
     * Менеджеры: «12,34,none» (id менеджеров и/или клиенты без менеджера).
     *
     * @return array<int, string>
     */
    private function clientManagers(string $managers): array
    {
        $parts = [];
        $seen = [];

        foreach (explode(',', $managers) as $value) {
            $value = trim($value);

            if ($value === 'none') {
                $normalized = 'none';
            } elseif (ctype_digit($value) && (int) $value > 0) {
                $normalized = (string) (int) $value;
            } else {
                continue;
            }

            if (isset($seen[$normalized])) {
                continue;
            }

            $seen[$normalized] = true;
            $parts[] = $normalized;
        }

        return $parts;
    }

    /**
     * Города клиентов: «Москва,Санкт-Петербург» (без пустых значений и дублей).
     *
     * @return array<int, string>
     */
    private function clientCities(string $cities): array
    {
        $parts = [];
        $seen = [];

        foreach (explode(',', $cities) as $value) {
            $value = trim($value);

            if ($value === '' || isset($seen[$value])) {
                continue;
            }

            $seen[$value] = true;
            $parts[] = $value;
        }

        return $parts;
    }

    /**
     * Последовательная сортировка: «name_desc,created_desc,...» (только допустимые условия, без дублей).
     */
    private function clientSort(string $sort): string
    {
        $allowed = ['name_asc', 'name_desc', 'created_desc', 'created_asc', 'requests_desc', 'requests_asc'];
        $parts = [];
        $seen = [];

        foreach (explode(',', $sort) as $criterion) {
            $criterion = trim($criterion);

            if ($criterion === '' || !in_array($criterion, $allowed, true) || isset($seen[$criterion])) {
                continue;
            }

            $seen[$criterion] = true;
            $parts[] = $criterion;
        }

        return $parts === [] ? 'name_asc' : implode(',', $parts);
    }

    private function requireClientsModule(): void
    {
        if (!$this->settings->clientsEnabled()) {
            throw new HttpException(403, 'module_disabled', 'Модуль клиентов отключён');
        }
    }

    private function requireMailRecovery(array $capabilities): void
    {
        if (!in_array('mail.recovery', $capabilities, true)) {
            throw new HttpException(403, 'forbidden', 'Недостаточно прав для отправки доступа');
        }
    }
}
