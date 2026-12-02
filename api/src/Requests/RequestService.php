<?php

declare(strict_types=1);

namespace App\Requests;

use App\Clients\ClientManagerService;
use App\Clients\ClientProvisioningService;
use App\Chat\ChatService;
use App\Core\Config;
use App\Core\Database;
use App\Core\RateLimiter;
use App\Export\TableExport;
use App\Http\HttpException;
use App\Repositories\ActivityTypeRepository;
use App\Repositories\AttachmentRepository;
use App\Repositories\RequestActivityRepository;
use App\Repositories\RequestAssignmentRepository;
use App\Repositories\RequestCommentRepository;
use App\Repositories\RequestHistoryRepository;
use App\Repositories\RequestRepository;
use App\Repositories\RequestStatusRepository;
use App\Repositories\SettingsRepository;
use App\Repositories\StocksRepository;
use App\Repositories\SubstitutionRepository;
use App\Repositories\UserRepository;
use App\Repositories\ViewLogRepository;
use App\Notifications\NotificationService;
use App\Prices\PriceService;
use App\Stocks\StockLotService;
use App\Stocks\StockReservationService;
use PDOException;
use Throwable;

final class RequestService
{
    private const PRIORITIES = [1, 2, 3];

    private const ITEMS_BRIEF_LIMIT = 15;

    public function __construct(
        private readonly RequestRepository $requests = new RequestRepository(),
        private readonly AttachmentRepository $attachments = new AttachmentRepository(),
        private readonly RequestStatusRepository $statuses = new RequestStatusRepository(),
        private readonly RequestHistoryRepository $history = new RequestHistoryRepository(),
        private readonly RequestCommentRepository $comments = new RequestCommentRepository(),
        private readonly ClientManagerService $clientManagers = new ClientManagerService(),
        private readonly UserRepository $users = new UserRepository(),
        private readonly RequestAssignmentRepository $assignments = new RequestAssignmentRepository(),
        private readonly ActivityTypeRepository $activityTypes = new ActivityTypeRepository(),
        private readonly RequestActivityRepository $activities = new RequestActivityRepository(),
        private readonly NotificationService $notifications = new NotificationService(),
        private readonly SubstitutionRepository $substitutions = new SubstitutionRepository(),
        private readonly SettingsRepository $settings = new SettingsRepository(),
        private readonly ViewLogRepository $views = new ViewLogRepository(),
        private readonly ChatService $chat = new ChatService(),
        private readonly StockReservationService $reservations = new StockReservationService(),
        private readonly PriceService $prices = new PriceService(),
        private readonly StocksRepository $stocks = new StocksRepository(),
        private readonly ClientProvisioningService $clientProvisioning = new ClientProvisioningService(),
        private readonly StockLotService $lots = new StockLotService()
    ) {
    }

    private ?array $substitutedIdsCache = null;

    private int $substitutedIdsUser = 0;

    public function assertAccess(array $user, array $capabilities, array $request): void
    {
        $this->assertCanView($user, $capabilities, $request);
    }

    public function canManageRequest(array $user, array $capabilities, array $request): bool
    {
        return $this->canManage($user, $capabilities, $request);
    }

    public function filters(array $user, array $capabilities): array
    {
        $warehouses = array_map(static fn (array $row): array => [
            'id' => (int) $row['warehouse_id'],
            'name' => (string) ($row['warehouse_name'] ?? ''),
            'count' => (int) ($row['open_count'] ?? 0),
        ], $this->requests->warehousesForScope($this->scopeFor($user, $capabilities)));

        return [
            'statuses' => $this->statuses(),
            'warehouses' => $warehouses,
            'sorts' => [
                ['code' => 'created_desc', 'title' => 'Сначала новые'],
                ['code' => 'created_asc', 'title' => 'Сначала старые'],
                ['code' => 'number_asc', 'title' => 'По номеру: возрастание'],
                ['code' => 'number_desc', 'title' => 'По номеру: убывание'],
                ['code' => 'subject_asc', 'title' => 'По теме: А–Я'],
                ['code' => 'subject_desc', 'title' => 'По теме: Я–А'],
                ['code' => 'client_asc', 'title' => 'По клиенту: А–Я'],
                ['code' => 'client_desc', 'title' => 'По клиенту: Я–А'],
                ['code' => 'manager_asc', 'title' => 'По менеджеру: А–Я'],
                ['code' => 'manager_desc', 'title' => 'По менеджеру: Я–А'],
                ['code' => 'positions_asc', 'title' => 'По номенклатуре: возрастание'],
                ['code' => 'positions_desc', 'title' => 'По номенклатуре: убывание'],
                ['code' => 'due_asc', 'title' => 'По сроку: раньше'],
                ['code' => 'due_desc', 'title' => 'По сроку: позже'],
                ['code' => 'priority_desc', 'title' => 'По приоритету'],
                ['code' => 'status', 'title' => 'По статусу: возрастание'],
                ['code' => 'status_desc', 'title' => 'По статусу: убывание'],
            ],
        ];
    }

    private function dateFilterValue(string $value): string
    {
        $value = trim($value);

        if ($value === '') {
            return '';
        }

        $date = \DateTimeImmutable::createFromFormat('!Y-m-d', $value);

        if ($date === false || $date->format('Y-m-d') !== $value) {
            throw new HttpException(422, 'validation_error', 'Некорректная дата периода');
        }

        return $value;
    }

    private function normalizeItems(mixed $raw): array
    {
        $items = RequestItems::normalize($raw);

        if ($items === []) {
            return $items;
        }

        $levelIds = array_map(
            static fn (array $item): int => (int) ($item['stock_level_id'] ?? 0),
            $items
        );

        if ($this->stocks->inactiveLevelIds($levelIds) !== []) {
            throw new HttpException(422, 'item_inactive', 'Номенклатура деактивирована и недоступна для заявок');
        }

        $result = [];

        foreach ($items as $item) {
            $result[] = $this->applyQtyRules($item);
        }

        return $result;
    }

    /**
     * Применяет per-item настройки количества (docs/quantity-units-spec.md):
     * qty_min/qty_step, unit_storage, конвертация quantity_sale→storage, снимки.
     *
     * @param array<string, mixed> $item
     * @return array<string, mixed>
     */
    private function applyQtyRules(array $item): array
    {
        $nameSid = $this->resolveNameSid($item);
        $q = $nameSid !== null
            ? $this->stocks->nomenclatureQty($nameSid)
            : [
                'unit' => (string) ($item['unit'] ?? ''),
                'unit_storage' => (string) ($item['unit'] ?? ''),
                'unit_sale' => (string) ($item['unit_sale'] ?? $item['unit'] ?? ''),
                'qty_step' => \App\Stocks\UnitConversion::DEFAULT_QTY_STEP,
                'qty_min' => \App\Stocks\UnitConversion::DEFAULT_QTY_MIN,
                'sale_to_storage_factor' => \App\Stocks\UnitConversion::DEFAULT_FACTOR,
                'price_unit' => null,
            ];

        $factor = (float) $q['sale_to_storage_factor'];
        $qtyStep = (float) $q['qty_step'];
        $qtyMin = (float) $q['qty_min'];
        $unitStorage = (string) $q['unit_storage'] !== '' ? (string) $q['unit_storage'] : (string) ($item['unit'] ?? '');
        $unitSale = (string) $q['unit_sale'] !== '' ? (string) $q['unit_sale'] : $unitStorage;
        $priceUnit = trim((string) ($q['price_unit'] ?? ''));
        $priceUnit = $priceUnit !== '' ? $priceUnit : $unitSale;

        $hasSale = isset($item['quantity_sale']) && $item['quantity_sale'] !== null;

        if ($hasSale) {
            // Канонический `quantity` из единицы продажи.
            // UnitConversion возвращает каноничную строку с 5 знаками — приводим к float,
            // дальше toStorage() принимает только float.
            $saleQty = (float) \App\Stocks\UnitConversion::roundToStep((float) $item['quantity_sale'], $qtyStep, $qtyMin);
            $quantityStorage = (float) \App\Stocks\UnitConversion::toStorage($saleQty, $factor);
        } else {
            // BC: `quantity` уже в единице хранения.
            $quantityStorage = round((float) $item['quantity'], \App\Stocks\UnitConversion::STORAGE_PRECISION);
            $saleQty = (float) \App\Stocks\UnitConversion::fromStorage($quantityStorage, $factor);
        }

        if ($quantityStorage <= 0.0) {
            // 0/минус в позиции не допускаем; `0→удалить` — на фронте, сервер ещё и защищает.
            $quantityStorage = $hasSale
                ? (float) \App\Stocks\UnitConversion::toStorage($qtyMin, $factor)
                : $quantityStorage;
        }

        return array_merge($item, [
            'quantity' => $quantityStorage,
            'unit' => $unitStorage !== '' ? $unitStorage : (string) ($item['unit'] ?? ''),
            'quantity_storage' => $quantityStorage,
            'quantity_sale' => $saleQty,
            'unit_sale' => $unitSale,
            'unit_storage' => $unitStorage,
            'conversion_factor' => $factor,
            'qty_step' => $qtyStep,
            'qty_min' => $qtyMin,
            'price_unit' => $priceUnit,
        ]);
    }

    /** @param array<string, mixed> $item */
    private function resolveNameSid(array $item): ?string
    {
        $levelId = (int) ($item['stock_level_id'] ?? 0);

        if ($levelId > 0) {
            $level = $this->stocks->findLevel($levelId);
            if ($level !== null && (string) ($level['name_sid'] ?? '') !== '') {
                return (string) $level['name_sid'];
            }
        }

        $name = trim((string) ($item['name'] ?? ''));
        if ($name !== '') {
            $nom = $this->stocks->nomenclatureByName($name);
            if ($nom !== null && (string) ($nom['SID'] ?? '') !== '') {
                return (string) $nom['SID'];
            }
        }

        return null;
    }

    private function itemsText(array $items): string
    {
        $lines = array_map(fn (array $item): string => $this->itemLine($item), $items);

        return "Номенклатура со склада:\n" . implode("\n", $lines);
    }

    private function itemLine(array $item): string
    {
        // Показываем количество в единице продажи, если она отличается от единицы хранения
        // (docs/quantity-units-spec.md, Фаза 2: снимки unit_sale/quantity_sale).
        $unitStorage = trim((string) ($item['unit_storage'] ?? $item['unit'] ?? ''));
        $unitSale = trim((string) ($item['unit_sale'] ?? ''));
        $quantitySale = isset($item['quantity_sale']) ? (float) $item['quantity_sale'] : null;
        $useSale = $quantitySale !== null && $unitSale !== '' && $unitSale !== $unitStorage;

        $quantity = $useSale ? (float) $quantitySale : (float) $item['quantity'];
        $unitName = $useSale ? $unitSale : $unitStorage;

        $unit = $unitName !== '' ? ' ' . $unitName : '';
        $warehouse = (string) ($item['warehouse_name'] ?? '') !== '' ? ' (' . $item['warehouse_name'] . ')' : '';

        return '— ' . $item['name'] . ': ' . $this->quantityText($quantity) . $unit . $warehouse;
    }

    private function quantityText(float $quantity): string
    {
        return rtrim(rtrim(number_format($quantity, 3, ',', ' '), '0'), ',');
    }

    private function itemsCountText(int $count): string
    {
        return $count . ' ед. номенклатуры';
    }

    private function defaultSubject(array $items): string
    {
        $date = date('d.m.Y');

        if ($items === []) {
            return 'Заявка от ' . $date;
        }

        return 'Заявка на ' . $this->itemsCountText(count($items)) . ' от ' . $date;
    }

    private function itemsBrief(array $items): string
    {
        $limit = self::ITEMS_BRIEF_LIMIT;
        $lines = [];

        foreach (array_slice($items, 0, $limit) as $item) {
            $lines[] = $this->itemLine($item);
        }

        if (count($items) > $limit) {
            $lines[] = '— и ещё ' . (count($items) - $limit) . ' ед. номенклатуры';
        }

        return implode("\n", $lines);
    }

    private function itemsMap(array $items): array
    {
        $map = [];

        foreach ($items as $item) {
            $key = ((int) ($item['warehouse_id'] ?? 0)) . '|' . mb_strtolower(trim((string) $item['name']));
            $map[$key] = $item;
        }

        return $map;
    }

    private function itemsAddedText(array $items): string
    {
        return $this->limitText(
            'Добавлено ' . $this->itemsCountText(count($items)) . ":\n" . $this->itemsBrief($items)
        );
    }

    private function itemsDiffText(array $before, array $after): string
    {
        $beforeMap = $this->itemsMap($before);
        $afterMap = $this->itemsMap($after);

        $added = [];
        $changed = [];
        $removed = [];

        foreach ($afterMap as $key => $item) {
            if (!isset($beforeMap[$key])) {
                $added[] = $item;

                continue;
            }

            if (abs((float) $beforeMap[$key]['quantity'] - (float) $item['quantity']) > 1e-9) {
                $changed[] = ['before' => $beforeMap[$key], 'after' => $item];
            }
        }

        foreach ($beforeMap as $key => $item) {
            if (!isset($afterMap[$key])) {
                $removed[] = $item;
            }
        }

        if ($added === [] && $changed === [] && $removed === []) {
            return '';
        }

        $parts = [];

        if ($added !== []) {
            $parts[] = "Добавлено:\n" . $this->itemsBrief($added);
        }

        if ($removed !== []) {
            $parts[] = "Убрано:\n" . $this->itemsBrief($removed);
        }

        if ($changed !== []) {
            $lines = [];

            foreach (array_slice($changed, 0, self::ITEMS_BRIEF_LIMIT) as $pair) {
                $unit = (string) ($pair['after']['unit'] ?? '') !== '' ? ' ' . $pair['after']['unit'] : '';
                $warehouse = (string) ($pair['after']['warehouse_name'] ?? '') !== '' ? ' (' . $pair['after']['warehouse_name'] . ')' : '';

                $lines[] = '— ' . $pair['after']['name'] . ': '
                    . $this->quantityText((float) $pair['before']['quantity']) . ' → '
                    . $this->quantityText((float) $pair['after']['quantity']) . $unit . $warehouse;
            }

            if (count($changed) > self::ITEMS_BRIEF_LIMIT) {
                $lines[] = '— и ещё ' . (count($changed) - self::ITEMS_BRIEF_LIMIT) . ' ед. номенклатуры';
            }

            $parts[] = "Изменено:\n" . implode("\n", $lines);
        }

        $parts[] = $after === []
            ? 'Осталось: номенклатуры нет'
            : 'Осталось ' . $this->itemsCountText(count($after)) . ":\n" . $this->itemsBrief($after);

        return $this->limitText(implode("\n\n", $parts));
    }

    public function statuses(): array
    {
        return array_map(static fn (array $row): array => [
            'code' => (string) $row['code'],
            'title' => (string) $row['title'],
            'sort' => (int) $row['sort'],
            'color' => (string) ($row['color'] ?? ''),
            'is_final' => (bool) $row['is_final'],
        ], $this->statuses->all());
    }

    public function isFinalStatus(?array $request): bool
    {
        if ($request === null) {
            return false;
        }

        $status = $this->statuses->map()[(string) ($request['status_id'] ?? '')] ?? null;

        return $status !== null && (bool) $status['is_final'];
    }

    public function list(array $user, array $capabilities, array $filters): array
    {
        $page = max(1, (int) ($filters['page'] ?? 1));
        $perPage = (int) ($filters['per_page'] ?? 20);
        $perPage = $perPage <= 0 ? 0 : min(500, max(5, $perPage));

        $result = $this->requests->list(
            $this->listFilters($filters, $user),
            $this->scopeFor($user, $capabilities),
            $page,
            $perPage
        );

        return [
            'items' => array_map([$this, 'mapRequest'], $result['items']),
            'total' => $result['total'],
            'page' => $page,
            'per_page' => $perPage,
        ];
    }

    public function export(array $user, array $capabilities, array $filters, string $format): array
    {
        $format = TableExport::normalizeFormat($format);

        $result = $this->requests->list(
            $this->listFilters($filters, $user),
            $this->scopeFor($user, $capabilities),
            1,
            100000
        );

        $rows = array_map(static fn (array $row): array => [
            (string) ($row['number'] ?? ''),
            (string) ($row['status_title'] ?? ''),
            (string) ($row['subject'] ?? ''),
            (string) ($row['client_name'] ?? ''),
            $row['manager_name'] !== null ? (string) $row['manager_name'] : '',
            (string) (int) ($row['items_count'] ?? 0),
            $row['created_at'] !== null ? (string) $row['created_at'] : '',
            $row['due_at'] !== null ? (string) $row['due_at'] : '',
            (int) ($row['is_overdue'] ?? 0) === 1 ? 'Да' : 'Нет',
        ], $result['items']);

        $section = [
            'headers' => [
                'Номер',
                'Статус',
                'Тема',
                'Клиент',
                'Менеджер',
                'Номенклатуры',
                'Создана',
                'Срок',
                'Просрочена',
            ],
            'rows' => $rows,
        ];

        $meta = [
            'Заявок: ' . count($rows),
            'Сформирован: ' . date('d.m.Y H:i'),
        ];

        return TableExport::build('Заявки ' . date('Y-m-d'), $format, [$section], $meta);
    }

    private function listFilters(array $filters, array $user): array
    {
        $managerScope = (string) ($filters['manager_scope'] ?? '');
        $managerScopesRaw = $filters['manager_scopes'] ?? [];
        $managerScopesRaw = is_array($managerScopesRaw) ? $managerScopesRaw : explode(',', (string) $managerScopesRaw);
        $managerScopes = array_values(array_intersect(
            array_map(static fn ($value): string => trim((string) $value), $managerScopesRaw),
            ['none', 'mine', 'others']
        ));
        $statusCodesRaw = $filters['statuses'] ?? [];
        $statusCodesRaw = is_array($statusCodesRaw) ? $statusCodesRaw : explode(',', (string) $statusCodesRaw);
        $statusCodes = array_values(array_filter(
            array_map(static fn ($value): string => trim((string) $value), $statusCodesRaw),
            static fn (string $code): bool => $code !== ''
        ));
        $state = (string) ($filters['state'] ?? '');
        $statesRaw = $filters['states'] ?? [];
        $statesRaw = is_array($statesRaw) ? $statesRaw : explode(',', (string) $statesRaw);
        $states = array_values(array_intersect(
            array_map(static fn ($value): string => trim((string) $value), $statesRaw),
            ['open', 'closed', 'overdue']
        ));
        $overdueRaw = $filters['overdue'] ?? [];
        $overdueRaw = is_array($overdueRaw) ? $overdueRaw : explode(',', (string) $overdueRaw);
        $overdue = array_values(array_intersect(
            array_map(static fn ($value): string => trim((string) $value), $overdueRaw),
            ['yes', 'no']
        ));
        $warehouseIdsRaw = $filters['warehouse_ids'] ?? [];
        $warehouseIdsRaw = is_array($warehouseIdsRaw) ? $warehouseIdsRaw : explode(',', (string) $warehouseIdsRaw);
        $warehouseIds = array_values(array_filter(
            array_map(static fn ($value): int => (int) $value, $warehouseIdsRaw),
            static fn (int $id): bool => $id > 0
        ));

        return [
            'status' => trim((string) ($filters['status'] ?? '')),
            'statuses' => $statusCodes,
            'q' => trim((string) ($filters['q'] ?? '')),
            'manager_scope' => in_array($managerScope, ['all', 'none', 'mine', 'others'], true) ? $managerScope : '',
            'manager_scopes' => $managerScopes,
            'manager_scope_user' => (int) $user['ID'],
            'manager_id' => $filters['manager_id'] ?? null,
            'client_id' => $filters['client_id'] ?? null,
            'state' => in_array($state, ['open', 'closed', 'overdue'], true) ? $state : '',
            'states' => $states,
            'overdue' => $overdue,
            'warehouse_id' => $filters['warehouse_id'] ?? null,
            'warehouse_ids' => $warehouseIds,
            'from' => $this->dateFilterValue((string) ($filters['from'] ?? '')),
            'to' => $this->dateFilterValue((string) ($filters['to'] ?? '')),
            'sort' => trim((string) ($filters['sort'] ?? '')),
        ];
    }

    public function summary(array $user, array $capabilities): array
    {
        $summary = $this->requests->summary($this->scopeFor($user, $capabilities));
        $summary['statuses'] = $this->statuses();

        return $summary;
    }

    public function detail(array $user, array $capabilities, int $id): array
    {
        $request = $this->requests->detail($id);

        if ($request === null) {
            throw new HttpException(404, 'not_found', 'Заявка не найдена');
        }

        $this->assertCanView($user, $capabilities, $request);

        $isStaff = (int) $user['LEVEL'] >= 10;

        if ($isStaff && !$this->views->recentExists('request', $id, (int) $user['ID'], 'view', 15)) {
            $this->views->add('request', $id, (int) $user['ID'], 'view');
        }

        $isManager = $this->canManage($user, $capabilities, $request);
        $status = $this->statuses->map()[(string) $request['status_id']] ?? null;
        $isFinal = $status !== null && (bool) $status['is_final'];
        $managerId = $request['manager_id'] !== null ? (int) $request['manager_id'] : null;
        $previousManager = $managerId !== null ? $this->assignments->previousManager($id, $managerId) : null;
        $chat = $this->chat->threadForClient($user, $capabilities, (int) $request['client_id'], $id);

        $decoratedItems = $this->prices->decorateItems(
            $this->requests->itemsForRequests([$id])[$id] ?? [],
            $user
        );

        return [
            'request' => $this->mapRequest($request),
            'items' => $decoratedItems['items'],
            'prices' => $decoratedItems['prices'],
            'history' => array_map(
                fn (array $row): array => $this->mapHistory($row, $isStaff),
                $this->history->listByRequest($id)
            ),
            'comments' => array_map(
                [$this, 'mapComment'],
                $this->comments->listByRequest($id, $isStaff)
            ),
            'assignments' => $isStaff
                ? array_map([$this, 'mapAssignment'], $this->assignments->listByRequest($id))
                : [],
            'activities' => array_map([$this, 'mapActivity'], array_values(array_filter(
                $this->activities->listByRequest($id),
                static fn (array $row): bool => $isStaff
                    || ($row['is_internal'] !== null
                        ? (int) $row['is_internal'] === 0
                        : (string) ($row['audience'] ?? 'all') !== 'manager')
            ))),
            'views' => $isStaff
                ? array_map(static fn (array $row): array => [
                    'id' => (int) $row['id'],
                    'action' => (string) $row['action'],
                    'user' => [
                        'id' => (int) $row['user_id'],
                        'name' => (string) $row['user_name'],
                        'level' => (int) $row['user_level'],
                    ],
                    'created_at' => (string) $row['created_at'],
                ], $this->views->listForEntity('request', $id, 30))
                : [],
            'previous_manager' => $previousManager !== null
                ? ['id' => (int) $previousManager['id'], 'name' => (string) $previousManager['name']]
                : null,
            'can' => [
                'closed' => $isFinal,
                'transition' => $isStaff && $this->canTransition($user, $capabilities, $request),
                'transition_to' => $this->transitionTargets($user, $capabilities, $request, $isManager),
                'cancel' => !$isStaff && $this->canTransition($user, $capabilities, $request),
                'claim' => $this->canClaim($user, $capabilities, $request),
                'assign' => $isManager && !$isFinal,
                'comment' => $isStaff,
                'comment_internal' => $isManager,
                'activity' => true,
                'edit' => $this->canEdit($user, $capabilities, $request),
                'priority' => $isStaff && $this->canEdit($user, $capabilities, $request),
                'meta' => $isStaff && !$isFinal && $this->canTransition($user, $capabilities, $request),
                'edit_text' => $isStaff && !$isFinal && $this->canTransition($user, $capabilities, $request),
                'edit_items' => $this->canEditItems($user, $capabilities, $request),
            ],
            'chat' => $chat,
        ];
    }

    public function create(array $user, array $capabilities, array $input): array
    {
        $this->requireCapability($capabilities, 'requests.create');

        if (!$this->settings->salesEnabled()) {
            throw new HttpException(403, 'sales_disabled', 'Продажи отключены: оформление заявок недоступно');
        }

        RateLimiter::hit('request.create', 'user:' . (int) $user['ID'], 60, 3600);

        $body = trim((string) ($input['body'] ?? ''));
        $items = $this->normalizeItems($input['items'] ?? []);
        $subject = trim((string) ($input['subject'] ?? ''));

        if ($subject === '') {
            $subject = $this->defaultSubject($items);
        }

        if (mb_strlen($subject) > 255) {
            $subject = mb_substr($subject, 0, 255);
        }

        if ($items !== []) {
            $body = trim($body === '' ? $this->itemsText($items) : $body . "\n\n" . $this->itemsText($items));
        }

        if (mb_strlen($body) > 5000) {
            $body = mb_substr($body, 0, 5000);
        }

        $priority = (int) ($input['priority'] ?? 2);

        if (!in_array($priority, self::PRIORITIES, true)) {
            $priority = 2;
        }

        $clientId = (int) $user['ID'];
        $requestedClientId = (int) ($input['client_id'] ?? 0);
        $newClient = is_array($input['new_client'] ?? null) ? $input['new_client'] : null;

        if ($newClient !== null) {
            if ((int) $user['LEVEL'] < 10) {
                throw new HttpException(403, 'forbidden', 'Заводить новых клиентов могут только сотрудники');
            }

            if ($requestedClientId > 0) {
                throw new HttpException(
                    422,
                    'client_conflict',
                    'Выберите существующего клиента или заведите нового, но не оба сразу'
                );
            }

            $clientId = 0;
        } elseif ($requestedClientId > 0 && $requestedClientId !== $clientId) {
            if ((int) $user['LEVEL'] < 10) {
                throw new HttpException(403, 'forbidden', 'Можно создавать заявки только от своего имени');
            }

            $client = $this->users->findById($requestedClientId);

            if ($client === null || ($client['ACTIVE'] ?? 'N') !== 'Y' || (int) $client['LEVEL'] !== 5) {
                throw new HttpException(422, 'validation_error', 'Клиент не найден');
            }

            $clientId = $requestedClientId;
        } elseif ((int) $user['LEVEL'] >= 10) {
            throw new HttpException(422, 'client_required', 'Выберите клиента, к которому привязать заявку');
        }

        $targetClient = $newClient !== null
            ? ['ID' => 0, 'LEVEL' => 5]
            : $this->users->findById($clientId);
        $availableTypes = $this->prices->enabledForUser($user)
            ? $this->prices->availableTypesForUser($targetClient, false)
            : [];
        $availableIds = array_map(static fn (array $type): int => (int) $type['id'], $availableTypes);
        $requestedTypeId = (int) ($input['price_type_id'] ?? 0);
        $priceTypeId = 0;

        if ($requestedTypeId > 0) {
            if (!in_array($requestedTypeId, $availableIds, true)) {
                throw new HttpException(422, 'price_type_invalid', 'Выбранный тип цены недоступен клиенту');
            }

            $priceTypeId = $requestedTypeId;
        } elseif (count($availableIds) === 1) {
            $priceTypeId = $availableIds[0];
        } elseif (count($availableIds) > 1) {
            throw new HttpException(422, 'price_type_required', 'Выберите тип цены для заявки');
        }

        $managerId = (int) $user['LEVEL'] >= 10 ? (int) $user['ID'] : null;
        $substitutionId = null;

        if ($managerId !== null) {
            $substitution = $this->substitutions->activeForManager($managerId);

            if ($substitution !== null) {
                $substitutionId = (int) $substitution['ID'];
                $managerId = (int) $substitution['substitute_id'];
            }
        } else {
            $boundManagerId = $this->clientManagers->managerIdFor($clientId);

            if ($boundManagerId !== null) {
                $effective = $this->clientManagers->effectiveForManager($boundManagerId);
                $managerId = $effective['id'];
                $substitutionId = $effective['substitution_id'];
            }
        }

        $slaHours = max(1, (int) ($this->settings->get('sla.resolution_hours') ?? Config::int('REQUEST_SLA_HOURS', 24)));

        $pdo = Database::pdo();
        $lockedRequest = 0;
        $pdo->beginTransaction();
        $createdClient = null;

        try {
            $this->requests->lockStockLevelsForItems($items);

            if ($newClient !== null) {
                $createdClient = $this->clientProvisioning->create($newClient, $user);
                $clientId = (int) $createdClient['id'];
            }

            $items = $this->prices->attachPrices(
                $items,
                $priceTypeId > 0 ? [$priceTypeId] : []
            );

            $id = $this->requests->create([
                'subject' => $subject,
                'body' => $body,
                'client_id' => $clientId,
                'manager_id' => $managerId,
                'status_id' => 'new',
                'priority' => $priority,
                'price_type_id' => $priceTypeId > 0 ? $priceTypeId : null,
                'source' => 'cabinet',
                'sla_hours' => $slaHours,
                'substitution_id' => $substitutionId,
            ]);

            $number = $this->requests->setNumber($id);
            $this->requests->createItems($id, $items);
            $this->reservations->lock($id);
            $lockedRequest = $id;
            $this->reservations->apply($id, $items);
            $this->history->add($id, (int) $user['ID'], null, 'new', 'Заявка создана');

            if ($items !== []) {
                $this->activities->add(
                    $id,
                    (int) $user['ID'],
                    'items',
                    'Состав заявки',
                    $this->itemsAddedText($items)
                );
            }

            if ($managerId !== null) {
                $this->assignments->add(
                    $id,
                    null,
                    $managerId,
                    (int) $user['ID'],
                    $substitutionId !== null ? 'Замещение: менеджер в отпуске' : 'Заявка создана менеджером'
                );
                $this->notifications->notify(
                    $managerId,
                    'request.new',
                    'Новая заявка ' . $number,
                    $subject,
                    $id,
                    ['request_number' => $number]
                );
            }

            $pdo->commit();
        } catch (Throwable $exception) {
            if ($pdo->inTransaction()) {
                $pdo->rollBack();
            }
            throw $exception;
        } finally {
            if ($lockedRequest > 0) {
                $this->reservations->unlock($lockedRequest);
            }
        }

        $result = $this->detail($user, $capabilities, $id);

        if ($createdClient !== null) {
            $result['client_access'] = [
                'id' => (int) $createdClient['id'],
                'name' => (string) $createdClient['name'],
                'login' => (string) $createdClient['login'],
                'password' => (string) $createdClient['password'],
                'email' => (string) $createdClient['email'],
                'phone' => (string) $createdClient['phone'],
            ];
        }

        return $result;
    }

    /**
     * Предварительный расчёт цен по составу заявки для текущего клиента
     * или выбранного клиента (сотрудником). Ничего не сохраняет.
     */
    public function preview(array $user, array $input): array
    {
        $items = $this->normalizeItems($input['items'] ?? []);
        $clientId = (int) ($input['client_id'] ?? 0);
        $target = $user;

        if (!empty($input['new_client'])) {
            if ((int) $user['LEVEL'] < 10) {
                throw new HttpException(403, 'forbidden', 'Новых клиентов заводят только сотрудники');
            }

            $target = ['ID' => 0, 'LEVEL' => 5];
        } elseif ($clientId > 0 && $clientId !== (int) $user['ID']) {
            if ((int) $user['LEVEL'] < 10) {
                throw new HttpException(403, 'forbidden', 'Можно смотреть цены только для себя');
            }

            $client = $this->users->findById($clientId);

            if ($client === null || (int) $client['LEVEL'] !== 5) {
                throw new HttpException(422, 'validation_error', 'Клиент не найден');
            }

            $target = $client;
        }

        if (!$this->prices->enabledForUser($user)) {
            return [
                'enabled' => false,
                'type' => null,
                'types' => [],
                'items' => [],
                'total' => null,
                'requires_type' => false,
            ];
        }

        $availableTypes = $this->prices->availableTypesForUser($target, false);
        $availableIds = array_map(static fn (array $type): int => (int) $type['id'], $availableTypes);
        $requestedTypeId = (int) ($input['price_type_id'] ?? 0);
        $selectedTypeId = 0;

        if ($requestedTypeId > 0) {
            if (!in_array($requestedTypeId, $availableIds, true)) {
                throw new HttpException(422, 'price_type_invalid', 'Выбранный тип цены недоступен клиенту');
            }

            $selectedTypeId = $requestedTypeId;
        } elseif (count($availableIds) === 1) {
            $selectedTypeId = $availableIds[0];
        }

        $rows = $this->prices->previewRows($this->prices->attachPrices(
            $items,
            $selectedTypeId > 0 ? [$selectedTypeId] : $availableIds
        ));
        $type = $selectedTypeId > 0 ? $this->prices->findType($selectedTypeId) : null;

        return [
            'enabled' => true,
            'type' => $type !== null ? ['id' => (int) $type['id'], 'title' => (string) $type['title']] : null,
            'types' => $availableTypes,
            'items' => $rows,
            'total' => $availableIds !== [] ? $this->prices->total($rows) : null,
            'requires_type' => count($availableIds) > 1 && $selectedTypeId === 0,
        ];
    }

    public function updateItems(array $user, array $capabilities, int $id, array $input): array
    {
        $version = isset($input['version']) ? (int) $input['version'] : null;
        $items = $this->normalizeItems($input['items'] ?? []);
        $comment = trim((string) ($input['comment'] ?? ''));

        $pdo = Database::pdo();
        $lockedRequest = 0;
        $pdo->beginTransaction();

        try {
            $request = $this->requests->findByIdForUpdate($id);

            if ($request === null) {
                throw new HttpException(404, 'not_found', 'Заявка не найдена');
            }

            // Acquire ALL level locks (new items and levels that will be
            // removed from the composition) before any consistent read pins a
            // REPEATABLE READ snapshot on this connection. The old levels come
            // from a separate connection, so they cannot create a snapshot.
            $this->requests->lockStockLevelsForItems(
                $items,
                $this->requests->itemLevelsForRequestFresh($id)
            );

            $this->assertCanView($user, $capabilities, $request);

            if (!$this->canEditItems($user, $capabilities, $request)) {
                throw new HttpException(403, 'forbidden', 'Изменять состав можно только у активной заявки');
            }

            $this->assertVersion($version, $request);

            $priceTypeId = (int) ($request['price_type_id'] ?? 0);
            $typeIds = $this->prices->enabledForUser($user)
                ? ($priceTypeId > 0
                    ? [$priceTypeId]
                    : $this->prices->availableTypeIdsForUser($this->users->findById((int) $request['client_id']), false))
                : [];

            $items = $this->prices->attachPrices($items, $typeIds);

            $before = $this->requests->itemsForRequests([$id])[$id] ?? [];

            $this->requests->replaceItems($id, $items);
            $this->reservations->lock($id);
            $lockedRequest = $id;
            $this->reservations->apply($id, $items);

            $diff = $this->itemsDiffText($before, $items);
            $comment = $comment !== '' ? mb_substr($comment, 0, 500) : '';
            $isStaff = (int) $user['LEVEL'] >= 10;

            if ($diff !== '') {
                $this->activities->add($id, (int) $user['ID'], 'items', 'Состав заявки изменён', $diff);
            }

            if ($comment !== '') {
                $this->activities->add(
                    $id,
                    (int) $user['ID'],
                    'items',
                    'Комментарий к составу',
                    $comment,
                    null,
                    $isStaff
                );
            }

            $this->notifications->notifyParticipants(
                $request,
                (int) $user['ID'],
                'request.items',
                'Заявка ' . (string) $request['number'] . ': изменён состав',
                $items === []
                    ? 'Номенклатура убрана из заявки'
                    : 'В заявке ' . $this->itemsCountText(count($items)) . '. Подробности — в истории заявки',
                ['request_number' => (string) $request['number']]
            );

            $pdo->commit();
        } catch (Throwable $exception) {
            // MariaDB rolls back the whole transaction itself after a deadlock.
            // Never issue a second rollBack() on the now-inactive connection.
            if ($pdo->inTransaction()) {
                $pdo->rollBack();
            }
            if ($this->isReservationDeadlock($exception)) {
                // A loser of a concurrent reservation must see the same domain
                // error as a sequential insufficient-stock request, not a raw
                // 500 from the storage engine. Only legacy levels are checked;
                // lot mode keeps its own error contract.
                $this->reservations->assertAvailableAfterConflict($id, $items);
            }
            throw $exception;
        } finally {
            if ($lockedRequest > 0) {
                $this->reservations->unlock($lockedRequest);
            }
        }

        return $this->detail($user, $capabilities, $id);
    }

    /** Only a confirmed deadlock from the storage engine is a retryable conflict. */
    private function isReservationDeadlock(Throwable $exception): bool
    {
        return $exception instanceof PDOException
            && (int) ($exception->errorInfo[1] ?? 0) === 1213;
    }

    private function canEdit(array $user, array $capabilities, array $request): bool
    {
        if ((string) $request['status_id'] !== 'new') {
            return false;
        }

        if ((int) $request['client_id'] === (int) $user['ID']) {
            return true;
        }

        return $this->canManage($user, $capabilities, $request);
    }

    private function canEditItems(array $user, array $capabilities, array $request): bool
    {
        if ($this->canEdit($user, $capabilities, $request)) {
            return true;
        }

        if ((int) ($user['LEVEL'] ?? 0) < 10) {
            return false;
        }

        $status = $this->statuses->map()[(string) $request['status_id']] ?? null;

        if ($status !== null && (bool) $status['is_final']) {
            return false;
        }

        return $this->canTransition($user, $capabilities, $request);
    }

    public function updateRequest(array $user, array $capabilities, int $id, array $input): array
    {
        $version = isset($input['version']) ? (int) $input['version'] : null;
        $subject = trim((string) ($input['subject'] ?? ''));
        $body = trim((string) ($input['body'] ?? ''));
        $items = $this->normalizeItems($input['items'] ?? []);

        if (mb_strlen($subject) > 255) {
            $subject = mb_substr($subject, 0, 255);
        }

        if (mb_strlen($body) > 5000) {
            $body = mb_substr($body, 0, 5000);
        }

        $pdo = Database::pdo();
        $lockedRequest = 0;
        $pdo->beginTransaction();

        try {
            $request = $this->requests->findByIdForUpdate($id);

            if ($request === null) {
                throw new HttpException(404, 'not_found', 'Заявка не найдена');
            }

            $this->requests->lockStockLevelsForItems(
                $items,
                $this->requests->itemLevelsForRequestFresh($id)
            );

            $this->assertCanView($user, $capabilities, $request);

            if (!$this->canEdit($user, $capabilities, $request)) {
                throw new HttpException(403, 'forbidden', 'Изменить заявку можно только в статусе «Новая»');
            }

            $this->assertVersion($version, $request);

            $beforeItems = $this->requests->itemsForRequests([$id])[$id] ?? [];

            if ($subject === '') {
                $subject = $this->defaultSubject($items !== [] ? $items : $beforeItems);
            }

            $oldSubject = (string) $request['subject'];
            $oldBody = (string) ($request['body'] ?? '');

            $subjectChanged = $subject !== $oldSubject;
            $bodyChanged = $body !== $oldBody;
            $itemsChanged = $this->itemsChanged($beforeItems, $items);

            $newClientId = isset($input['client_id']) ? (int) $input['client_id'] : 0;

            if ($newClientId > 0 && $newClientId !== (int) $request['client_id']) {
                throw new HttpException(422, 'client_locked', 'Клиента заявки нельзя изменить после создания');
            }

            $priority = null;

            if (array_key_exists('priority', $input) && (int) $user['LEVEL'] >= 10) {
                $candidate = (int) $input['priority'];

                if (in_array($candidate, self::PRIORITIES, true) && $candidate !== (int) $request['priority']) {
                    $priority = $candidate;
                }
            }

            if ($subjectChanged || $bodyChanged) {
                $this->requests->updateDetails($id, $subject, $body);
            }

            if ($itemsChanged) {
                if (!$this->settings->salesEnabled()) {
                    throw new HttpException(403, 'sales_disabled', 'Продажи отключены: изменение состава заявки недоступно');
                }

                $priceTypeId = (int) ($request['price_type_id'] ?? 0);
                $typeIds = $this->prices->enabledForUser($user)
                    ? ($priceTypeId > 0
                        ? [$priceTypeId]
                        : $this->prices->availableTypeIdsForUser($this->users->findById((int) $request['client_id']), false))
                    : [];

                $items = $this->prices->attachPrices($items, $typeIds);

                $this->requests->replaceItems($id, $items);
                $this->reservations->lock($id);
                $lockedRequest = $id;
                $this->reservations->apply($id, $items);
            }

            if ($priority !== null) {
                $this->requests->updatePriority($id, $priority);

                $this->activities->add(
                    $id,
                    (int) $user['ID'],
                    'priority',
                    'Приоритет изменён',
                    'Было: ' . $this->priorityText((int) $request['priority']) . ' → Стало: ' . $this->priorityText($priority)
                );

                $this->notifications->notifyParticipants(
                    $request,
                    (int) $user['ID'],
                    'request.priority',
                    'Заявка ' . (string) $request['number'] . ': приоритет изменён',
                    'Новый приоритет: ' . $this->priorityText($priority),
                    ['request_number' => (string) $request['number']]
                );
            }

            if ($subjectChanged || $bodyChanged) {
                $lines = [];

                if ($subjectChanged) {
                    $lines[] = 'Тема: «' . $oldSubject . '» → «' . $subject . '»';
                }

                if ($bodyChanged) {
                    $lines[] = $oldBody === ''
                        ? "Добавлено описание:\n" . $body
                        : "Описание (было):\n" . $oldBody;
                }

                $this->activities->add(
                    $id,
                    (int) $user['ID'],
                    'edit',
                    'Заявка изменена',
                    $this->limitText(implode("\n\n", $lines))
                );
            }

            if ($itemsChanged) {
                $diff = $this->itemsDiffText($beforeItems, $items);

                if ($diff !== '') {
                    $this->activities->add($id, (int) $user['ID'], 'items', 'Состав заявки изменён', $diff);
                }
            }

            if ($subjectChanged || $bodyChanged || $itemsChanged) {
                $this->notifications->notifyParticipants(
                    $request,
                    (int) $user['ID'],
                    'request.edit',
                    'Заявка ' . (string) $request['number'] . ': изменена',
                    'Тема, описание или состав заявки обновлены. Подробности — в истории заявки',
                    ['request_number' => (string) $request['number']]
                );
            }

            $pdo->commit();
        } catch (Throwable $exception) {
            if ($pdo->inTransaction()) {
                $pdo->rollBack();
            }
            throw $exception;
        } finally {
            if ($lockedRequest > 0) {
                $this->reservations->unlock($lockedRequest);
            }
        }

        return $this->detail($user, $capabilities, $id);
    }

    public function updateMeta(array $user, array $capabilities, int $id, array $input): array
    {
        $version = isset($input['version']) ? (int) $input['version'] : null;
        $comment = trim((string) ($input['comment'] ?? ''));
        $dueChanged = false;

        $pdo = Database::pdo();
        $lockedRequest = 0;
        $pdo->beginTransaction();

        try {
            $request = $this->requests->findByIdForUpdate($id);

            if ($request === null) {
                throw new HttpException(404, 'not_found', 'Заявка не найдена');
            }

            $this->assertCanView($user, $capabilities, $request);

            if (!$this->canTransition($user, $capabilities, $request)) {
                throw new HttpException(403, 'forbidden', 'Недостаточно прав для изменения заявки');
            }

            $isStaff = (int) ($user['LEVEL'] ?? 0) >= 10;

            if (!$isStaff && (array_key_exists('subject', $input) || array_key_exists('body', $input))) {
                throw new HttpException(403, 'forbidden', 'Редактирование текста заявки доступно сотрудникам');
            }

            if (!$isStaff && (array_key_exists('priority', $input) || array_key_exists('due_at', $input))) {
                throw new HttpException(403, 'forbidden', 'Изменение приоритета и срока доступно сотрудникам');
            }

            $status = $this->statuses->map()[(string) $request['status_id']] ?? null;
            $isFinal = $status !== null && (bool) $status['is_final'];

            if ($isFinal && (array_key_exists('priority', $input) || array_key_exists('due_at', $input))) {
                throw new HttpException(422, 'final_status', 'Заявка завершена — изменения недоступны');
            }

            $this->assertVersion($version, $request);

            $newSubject = array_key_exists('subject', $input)
                ? trim((string) $input['subject'])
                : (string) $request['subject'];
            $newBody = array_key_exists('body', $input)
                ? trim((string) $input['body'])
                : (string) ($request['body'] ?? '');

            if (array_key_exists('subject', $input) && $newSubject === '') {
                throw new HttpException(422, 'validation_error', 'Тема заявки не может быть пустой');
            }

            if (mb_strlen($newSubject) > 255) {
                $newSubject = mb_substr($newSubject, 0, 255);
            }

            if (mb_strlen($newBody) > 5000) {
                $newBody = mb_substr($newBody, 0, 5000);
            }

            $subjectChanged = $newSubject !== (string) $request['subject'];
            $bodyChanged = $newBody !== (string) ($request['body'] ?? '');

            if ($subjectChanged || $bodyChanged) {
                $this->requests->updateDetails($id, $newSubject, $newBody);

                if ($subjectChanged) {
                    $this->activities->add(
                        $id,
                        (int) $user['ID'],
                        'subject',
                        'Тема изменена',
                        'Было: «' . (string) $request['subject'] . '» → Стало: «' . $newSubject . '»'
                    );
                }

                if ($bodyChanged) {
                    $this->activities->add(
                        $id,
                        (int) $user['ID'],
                        'body',
                        'Описание изменено',
                        $newBody !== '' ? 'Новое описание: ' . $newBody : 'Описание очищено'
                    );
                }
            }

            if (array_key_exists('priority', $input)) {
                $candidate = (int) $input['priority'];

                if (!in_array($candidate, self::PRIORITIES, true)) {
                    throw new HttpException(422, 'validation_error', 'Неизвестный приоритет');
                }

                if ($candidate !== (int) $request['priority']) {
                    $this->requests->updatePriority($id, $candidate);

                    $this->activities->add(
                        $id,
                        (int) $user['ID'],
                        'priority',
                        'Приоритет изменён',
                        'Было: ' . $this->priorityText((int) $request['priority']) . ' → Стало: ' . $this->priorityText($candidate)
                    );

                    $this->notifications->notifyParticipants(
                        $request,
                        (int) $user['ID'],
                        'request.priority',
                        'Заявка ' . (string) $request['number'] . ': приоритет изменён',
                        'Новый приоритет: ' . $this->priorityText($candidate),
                        ['request_number' => (string) $request['number']]
                    );
                }
            }

            if (array_key_exists('due_at', $input)) {
                $raw = trim((string) ($input['due_at'] ?? ''));

                if ($raw === '') {
                    throw new HttpException(422, 'due_required', 'Срок заявки обязателен');
                }

                $timestamp = strtotime($raw);

                if ($timestamp === false) {
                    throw new HttpException(422, 'validation_error', 'Некорректная дата срока');
                }

                $dueAt = date('Y-m-d H:i:s', $timestamp);

                $current = $request['due_at'] !== null && (string) $request['due_at'] !== ''
                    ? (string) $request['due_at']
                    : null;

                if ($dueAt !== $current) {
                    $dueChanged = true;

                    if (mb_strlen($comment) < 3) {
                        throw new HttpException(422, 'comment_required', 'Укажите комментарий (не менее 3 символов)');
                    }

                    if (mb_strlen($comment) > 5000) {
                        throw new HttpException(422, 'validation_error', 'Комментарий слишком длинный');
                    }

                    $this->requests->updateDueAt($id, $dueAt);

                    $this->activities->add(
                        $id,
                        (int) $user['ID'],
                        'due',
                        'Срок изменён',
                        ($current !== null ? 'Было: ' . $current : 'Срок не был задан')
                            . ' → Стало: ' . $dueAt
                    );

                    if ($comment !== '') {
                        $this->activities->add(
                            $id,
                            (int) $user['ID'],
                            'due',
                            'Комментарий к сроку',
                            $comment,
                            null,
                            true
                        );
                    }

                    $this->notifications->notifyParticipants(
                        $request,
                        (int) $user['ID'],
                        'request.due',
                        'Заявка ' . (string) $request['number'] . ': изменён срок',
                        'Новый срок: ' . $dueAt,
                        ['request_number' => (string) $request['number']]
                    );
                }
            }

            if ($comment !== '' && !$dueChanged && $isStaff) {
                if (mb_strlen($comment) < 3) {
                    throw new HttpException(422, 'validation_error', 'Комментарий слишком короткий');
                }

                $this->activities->add(
                    $id,
                    (int) $user['ID'],
                    'other',
                    'Комментарий к изменению',
                    mb_substr($comment, 0, 5000)
                );
            }

            $pdo->commit();
        } catch (Throwable $exception) {
            if ($pdo->inTransaction()) {
                $pdo->rollBack();
            }
            throw $exception;
        } finally {
            if ($lockedRequest > 0) {
                $this->reservations->unlock($lockedRequest);
            }
        }

        return $this->detail($user, $capabilities, $id);
    }

    private function priorityText(int $priority): string
    {
        return match ($priority) {
            1 => 'Высокий',
            3 => 'Низкий',
            default => 'Обычный',
        };
    }

    private function itemsChanged(array $before, array $after): bool
    {
        if (count($before) !== count($after)) {
            return true;
        }

        $beforeMap = $this->itemsMap($before);
        $afterMap = $this->itemsMap($after);

        if (count($beforeMap) !== count($afterMap)) {
            return true;
        }

        foreach ($afterMap as $key => $item) {
            if (!isset($beforeMap[$key])) {
                return true;
            }

            if (abs((float) $beforeMap[$key]['quantity'] - (float) $item['quantity']) > 1e-9) {
                return true;
            }
        }

        return false;
    }

    private function limitText(string $text): string
    {
        if (mb_strlen($text) > 2000) {
            return mb_substr($text, 0, 1990) . '…';
        }

        return $text;
    }

    public function transition(array $user, array $capabilities, int $id, array $input, bool $requireVersion = true): array
    {
        $toStatus = trim((string) ($input['to_status'] ?? ''));
        $comment = trim((string) ($input['comment'] ?? ''));
        $version = isset($input['version']) ? (int) $input['version'] : null;

        if (mb_strlen($comment) > 5000) {
            throw new HttpException(422, 'validation_error', 'Комментарий слишком длинный');
        }

        if (!$this->statuses->exists($toStatus)) {
            throw new HttpException(422, 'validation_error', 'Неизвестный статус');
        }

        $pdo = Database::pdo();
        $lockedRequest = 0;
        $pdo->beginTransaction();

        try {
            // F-03: acquire the unified request advisory lock before any row lock.
            $this->reservations->lock($id);
            $lockedRequest = $id;
            $request = $this->requests->findByIdForUpdate($id);

            if ($request === null) {
                throw new HttpException(404, 'not_found', 'Заявка не найдена');
            }

            // Lock every level that release() will update BEFORE any consistent
            // read pins a REPEATABLE READ snapshot. The level list is read on a
            // separate connection so this connection keeps no snapshot. Without
            // this, a concurrent reservation committing a stock_levels change
            // makes MariaDB 11.8 raise ER_CHECKREAD (1020) on release's UPDATE.
            $this->requests->lockStockLevelsForItems(
                [],
                $this->reservations->reservedLevelsMap($id)
            );

            $this->assertCanView($user, $capabilities, $request);

            if (!$this->canTransition($user, $capabilities, $request)) {
                throw new HttpException(403, 'forbidden', 'Недостаточно прав для смены статуса');
            }

            $isManager = $this->canManage($user, $capabilities, $request);

            // Staff-side status changes require the capability. The separate
            // client-owner cancellation path below intentionally stays unchanged.
            if ($isManager && !in_array('requests.transition', $capabilities, true)) {
                throw new HttpException(403, 'forbidden', 'Недостаточно прав для смены статуса');
            }

            if (!$isManager && $toStatus !== 'canceled') {
                throw new HttpException(403, 'forbidden', 'Клиент может только отменить заявку');
            }

            if ($requireVersion) {
                $this->assertVersion($version, $request);
            }

            $fromStatus = (string) $request['status_id'];

            if ($fromStatus === $toStatus) {
                throw new HttpException(422, 'validation_error', 'Заявка уже в этом статусе');
            }

            $allowedTargets = $isManager ? $this->allowedTargets($fromStatus) : ['canceled'];

            if (!in_array($toStatus, $allowedTargets, true)) {
                $fromTitle = (string) ($this->statuses->map()[$fromStatus]['title'] ?? $fromStatus);

                throw new HttpException(
                    422,
                    'invalid_transition',
                    'Из статуса «' . $fromTitle . '» нельзя перейти в этот статус'
                );
            }

            $target = $this->statuses->map()[$toStatus] ?? null;

            if ($target === null) {
                throw new HttpException(422, 'validation_error', 'Неизвестный статус');
            }

            $timestampOps = [];

            if (!(bool) $target['is_final']) {
                $timestampOps['resolved_at'] = 'clear';
                $timestampOps['closed_at'] = 'clear';
            }

            if ($fromStatus === 'new' && $toStatus !== 'canceled' && empty($request['first_response_at'])) {
                $timestampOps['first_response_at'] = 'set';
            }

            if ($toStatus === 'resolved') {
                $timestampOps['resolved_at'] = 'set';
            }

            if (in_array($toStatus, ['closed', 'canceled'], true)) {
                $timestampOps['closed_at'] = 'set';
            }

            $fromTitle = (string) ($this->statuses->map()[$fromStatus]['title'] ?? $fromStatus);
            $historyComment = 'Было: ' . $fromTitle . ' → Стало: ' . (string) $target['title'];

            if ($comment !== '') {
                $historyComment .= "\n" . $comment;
            }

            $this->requests->applyTransition($id, $toStatus, $timestampOps);

            if ($toStatus === 'canceled') {
                $this->reservations->release($id);
            }

            // Lot mode: closed is administrative closure, not physical issue.
            // Release the unused part of the reservation in the same transaction.
            // The advisory lock is already held from the start of this transaction.
            if ($toStatus === 'closed' && $this->lots->hasLotReservations($id)) {
                $this->reservations->release($id);
            }

            $this->history->add($id, (int) $user['ID'], $fromStatus, $toStatus, $historyComment);

            $this->notifications->notifyParticipants(
                $request,
                (int) $user['ID'],
                'request.status',
                'Заявка ' . (string) $request['number'] . ': ' . $fromTitle . ' → ' . (string) $target['title'],
                null,
                ['request_number' => (string) $request['number']]
            );

            $pdo->commit();
        } catch (Throwable $exception) {
            if ($pdo->inTransaction()) {
                $pdo->rollBack();
            }
            throw $exception;
        } finally {
            if ($lockedRequest > 0) {
                $this->reservations->unlock($lockedRequest);
            }
        }

        return $this->detail($user, $capabilities, $id);
    }

    public function claim(array $user, array $capabilities, int $id): array
    {
        $this->requireCapability($capabilities, 'requests.transition');

        $pdo = Database::pdo();
        $lockedRequest = 0;
        $pdo->beginTransaction();

        try {
            $request = $this->requests->findByIdForUpdate($id);

            if ($request === null) {
                throw new HttpException(404, 'not_found', 'Заявка не найдена');
            }

            if (!$this->canClaim($user, $capabilities, $request)) {
                throw new HttpException(409, 'already_assigned', 'Заявка уже назначена другому менеджеру');
            }

            $currentManagerId = $request['manager_id'] !== null ? (int) $request['manager_id'] : null;

            $this->requests->assignManager($id, (int) $user['ID']);
            $this->assignments->add($id, $currentManagerId, (int) $user['ID'], (int) $user['ID'], 'Взял заявку в работу');
            $this->history->add(
                $id,
                (int) $user['ID'],
                (string) $request['status_id'],
                (string) $request['status_id'],
                'Взял заявку в работу'
            );

            $this->notifications->notify(
                (int) $request['client_id'],
                'request.claim',
                'Заявка ' . (string) $request['number'] . ' взята в работу',
                (string) ($user['FULL_NAME'] ?? ''),
                $id,
                ['request_number' => (string) $request['number']]
            );

            $pdo->commit();
        } catch (Throwable $exception) {
            if ($pdo->inTransaction()) {
                $pdo->rollBack();
            }
            throw $exception;
        } finally {
            if ($lockedRequest > 0) {
                $this->reservations->unlock($lockedRequest);
            }
        }

        return $this->detail($user, $capabilities, $id);
    }

    public function assignRequest(array $user, array $capabilities, int $id, array $input, bool $requireVersion = true): array
    {
        $comment = trim((string) ($input['comment'] ?? ''));

        if (mb_strlen($comment) < 3) {
            throw new HttpException(422, 'comment_required', 'Передача заявки требует пояснения');
        }

        if (mb_strlen($comment) > 5000) {
            throw new HttpException(422, 'validation_error', 'Комментарий слишком длинный');
        }

        $hasManager = array_key_exists('manager_id', $input)
            && $input['manager_id'] !== null
            && $input['manager_id'] !== '';
        $managerId = $hasManager ? (int) $input['manager_id'] : null;
        $version = isset($input['version']) ? (int) $input['version'] : null;

        $pdo = Database::pdo();
        $lockedRequest = 0;
        $pdo->beginTransaction();

        try {
            $request = $this->requests->findByIdForUpdate($id);

            if ($request === null) {
                throw new HttpException(404, 'not_found', 'Заявка не найдена');
            }

            $this->assertCanView($user, $capabilities, $request);

            if (!$this->canManage($user, $capabilities, $request)) {
                throw new HttpException(403, 'forbidden', 'Передавать заявку может её менеджер или РОП');
            }

                if ($requireVersion) {
                    $this->assertVersion($version, $request);
                }

            $status = $this->statuses->map()[(string) $request['status_id']] ?? null;

            if ($status !== null && (bool) $status['is_final']) {
                throw new HttpException(422, 'final_status', 'Заявка закрыта — сначала верните её в работу');
            }

            $currentManagerId = $request['manager_id'] !== null ? (int) $request['manager_id'] : null;

            if ($managerId !== null) {
                if ($managerId === $currentManagerId) {
                    throw new HttpException(422, 'same_manager', 'Заявка уже назначена этому менеджеру');
                }

                $manager = $this->users->findById($managerId);

                if (
                    $manager === null
                    || ($manager['ACTIVE'] ?? 'N') !== 'Y'
                    || !in_array((int) $manager['LEVEL'], [10, 50, 90], true)
                ) {
                    throw new HttpException(422, 'validation_error', 'Менеджер не найден');
                }
            }

            $this->requests->assignManager($id, $managerId);
            $this->assignments->add($id, $currentManagerId, $managerId, (int) $user['ID'], $comment);

            $historyComment = $managerId === null
                ? 'Передал в поиск менеджера: ' . $comment
                : 'Передал заявку: ' . $comment;

            $this->history->add(
                $id,
                (int) $user['ID'],
                (string) $request['status_id'],
                (string) $request['status_id'],
                $historyComment
            );

            $number = (string) $request['number'];

            if ($managerId !== null && $managerId !== (int) $user['ID']) {
                $this->notifications->notify(
                    $managerId,
                    'request.assigned',
                    'Вам передана заявка ' . $number,
                    $comment,
                    $id,
                    ['request_number' => $number]
                );
            }

            if (
                $currentManagerId !== null
                && $currentManagerId !== (int) $user['ID']
                && $currentManagerId !== $managerId
            ) {
                $this->notifications->notify(
                    $currentManagerId,
                    'request.transferred',
                    'Заявка ' . $number . ' передана',
                    $comment,
                    $id,
                    ['request_number' => $number]
                );
            }

            if ((int) $request['client_id'] !== (int) $user['ID']) {
                $managerName = '';

                if ($managerId !== null) {
                    $managerRow = $this->users->findById($managerId);
                    $managerName = (string) ($managerRow['FULL_NAME'] ?? '');
                }

                $this->notifications->notify(
                    (int) $request['client_id'],
                    'request.assign',
                    $managerId !== null
                        ? 'Заявка ' . $number . ': назначен ' . $managerName
                        : 'Заявка ' . $number . ': снят менеджер',
                    null,
                    $id,
                    ['request_number' => $number]
                );
            }

            $pdo->commit();
        } catch (Throwable $exception) {
            if ($pdo->inTransaction()) {
                $pdo->rollBack();
            }
            throw $exception;
        } finally {
            if ($lockedRequest > 0) {
                $this->reservations->unlock($lockedRequest);
            }
        }

        return $this->detail($user, $capabilities, $id);
    }

    public function activityTypes(array $capabilities): array
    {
        $isManagerRole = $this->isManagerRole($capabilities);

        $items = array_map(static fn (array $row): array => [
            'code' => (string) $row['code'],
            'title' => (string) $row['title'],
            'audience' => (string) $row['audience'],
            'sort' => (int) $row['sort'],
        ], $this->activityTypes->all());

        return array_values(array_filter($items, static function (array $item) use ($isManagerRole): bool {
            if ($item['audience'] === 'all') {
                return true;
            }

            return $item['audience'] === 'manager' ? $isManagerRole : !$isManagerRole;
        }));
    }

    public function addActivity(array $user, array $capabilities, int $id, array $input): array
    {
        $typeCode = trim((string) ($input['type'] ?? ''));
        $subject = trim((string) ($input['subject'] ?? ''));
        $body = trim((string) ($input['body'] ?? ''));

        $request = $this->requests->detail($id);

        if ($request === null) {
            throw new HttpException(404, 'not_found', 'Заявка не найдена');
        }

        $this->assertCanView($user, $capabilities, $request);

        if ($this->isFinalStatus($request)) {
            throw new HttpException(422, 'final_status', 'Заявка закрыта — добавление событий недоступно');
        }

        $type = $this->activityTypes->map()[$typeCode] ?? null;

        if ($type === null || !(bool) $type['is_active']) {
            throw new HttpException(422, 'validation_error', 'Выберите активность из списка');
        }

        $isManagerRole = $this->isManagerRole($capabilities);
        $audience = (string) $type['audience'];
        $allowed = $audience === 'all'
            || ($audience === 'manager' && $isManagerRole)
            || ($audience === 'client' && !$isManagerRole);

        if (!$allowed) {
            throw new HttpException(403, 'forbidden', 'Эта активность недоступна для вашей роли');
        }

        if ($typeCode === 'custom' && $subject === '') {
            throw new HttpException(422, 'validation_error', 'Укажите тему события');
        }

        if ($subject === '') {
            $subject = (string) $type['title'];
        }

        if (mb_strlen($subject) > 255) {
            $subject = mb_substr($subject, 0, 255);
        }

        if (str_starts_with($typeCode, 'other') && mb_strlen($body) < 3) {
            throw new HttpException(422, 'validation_error', 'Для «Другое» опишите активность');
        }

        if (mb_strlen($body) > 2000) {
            $body = mb_substr($body, 0, 2000);
        }

        $isInternal = $audience === 'manager'
            || ($isManagerRole && (bool) ($input['is_internal'] ?? true));
        $attachmentId = (int) ($input['attachment_id'] ?? 0);

        if ($attachmentId > 0) {
            $attachment = $this->attachments->findById($attachmentId);

            if ($attachment === null || (int) $attachment['request_id'] !== $id) {
                throw new HttpException(422, 'validation_error', 'Файл не найден у заявки');
            }

            $fileInternal = (int) ($attachment['is_internal'] ?? 0) === 1;

            if ($fileInternal !== $isInternal) {
                throw new HttpException(
                    422,
                    'validation_error',
                    'Видимость файла и события должна совпадать'
                );
            }
        }

        $occurredAt = null;
        $occurredRaw = trim((string) ($input['occurred_at'] ?? ''));

        if ($occurredRaw !== '') {
            $timestamp = strtotime($occurredRaw);

            if ($timestamp === false) {
                throw new HttpException(422, 'validation_error', 'Некорректная дата действия');
            }

            $occurredAt = date('Y-m-d H:i:s', $timestamp);
        }

        $this->activities->add(
            $id,
            (int) $user['ID'],
            $typeCode,
            $subject,
            $body !== '' ? $body : null,
            $occurredAt,
            $isInternal,
            $attachmentId > 0 ? $attachmentId : null
        );

        $this->notifications->notifyParticipants(
            $request,
            (int) $user['ID'],
            'request.activity',
            'Событие по заявке ' . (string) $request['number'] . ': ' . $subject,
            $body !== '' ? $body : null,
            // The upload itself emits request.photo with the file ID; emitting
            // here as well would notify the same action twice.
            [],
            !$isInternal
        );

        return $this->detail($user, $capabilities, $id);
    }

    public function addComment(array $user, array $capabilities, int $id, array $input): array
    {
        if ((int) $user['LEVEL'] < 10) {
            throw new HttpException(403, 'forbidden', 'Комментарии доступны только сотрудникам');
        }

        RateLimiter::hit('request.comment', 'user:' . (int) $user['ID'], 120, 3600);

        $body = trim((string) ($input['body'] ?? ''));

        if ($body === '') {
            throw new HttpException(422, 'validation_error', 'Введите текст комментария');
        }

        if (mb_strlen($body) > 5000) {
            $body = mb_substr($body, 0, 5000);
        }

        $request = $this->requests->detail($id);

        if ($request === null) {
            throw new HttpException(404, 'not_found', 'Заявка не найдена');
        }

        $this->assertCanView($user, $capabilities, $request);

        if ($this->isFinalStatus($request)) {
            throw new HttpException(422, 'final_status', 'Заявка закрыта — добавление комментариев недоступно');
        }

        $isInternal = $this->canManage($user, $capabilities, $request)
            && (bool) ($input['is_internal'] ?? true);
        $this->comments->add($id, (int) $user['ID'], $body, $isInternal);

        // request.comment already has an EVENTS entry, an email template and
        // per-user toggles, but no notification was ever emitted. Internal
        // comments stay inside the team: the client is not notified.
        $this->notifications->notifyParticipants(
            $request,
            (int) $user['ID'],
            'request.comment',
            'Комментарий к заявке ' . (string) $request['number'],
            $body,
            [],
            !$isInternal
        );

        return $this->detail($user, $capabilities, $id);
    }

    private function scopeFor(array $user, array $capabilities): array
    {
        // Политика 3.4.1: сотрудники видят все заявки, включая экспорт;
        // привязка к менеджеру не ограничивает выборку. requests.view.own/all
        // не влияют на scope (view.all используется для замещений и управления).
        if ((int) $user['LEVEL'] >= 10) {
            return [];
        }

        return [
            'participant_id' => (int) $user['ID'],
            'client_only' => true,
        ];
    }

    private function substitutedIds(array $user): array
    {
        $userId = (int) $user['ID'];

        if ($this->substitutedIdsCache === null || $this->substitutedIdsUser !== $userId) {
            $this->substitutedIdsUser = $userId;
            $this->substitutedIdsCache = $this->substitutions->activeSubstitutedIds($userId);
        }

        return $this->substitutedIdsCache;
    }

    private function assertCanView(array $user, array $capabilities, array $request): void
    {
        // Политика 3.4.1: все сотрудники просматривают любую заявку.
        if ((int) $user['LEVEL'] >= 10) {
            return;
        }

        $isClient = (int) $request['client_id'] === (int) $user['ID'];

        if (!$isClient) {
            throw new HttpException(403, 'forbidden', 'Нет доступа к заявке');
        }
    }

    private function canManage(array $user, array $capabilities, array $request): bool
    {
        if ((int) $user['LEVEL'] < 10) {
            return false;
        }

        if (in_array('requests.view.all', $capabilities, true)) {
            return true;
        }

        $managerId = (int) ($request['manager_id'] ?? 0);

        if ($managerId === (int) $user['ID']) {
            return true;
        }

        return in_array($managerId, $this->substitutedIds($user), true);
    }

    private function canTransition(array $user, array $capabilities, array $request): bool
    {
        if ($this->canManage($user, $capabilities, $request)) {
            return true;
        }

        if ((int) $request['client_id'] !== (int) $user['ID']) {
            return false;
        }

        $status = $this->statuses->map()[(string) $request['status_id']] ?? null;

        return $status !== null && !(bool) $status['is_final'];
    }

    private function canClaim(array $user, array $capabilities, array $request): bool
    {
        if ((int) $user['LEVEL'] < 10) {
            return false;
        }

        if (!in_array('requests.transition', $capabilities, true)) {
            return false;
        }

        return $request['manager_id'] === null || (int) $request['manager_id'] === 0;
    }

    private const TRANSITIONS = [
        'new' => ['accepted', 'in_progress', 'waiting', 'closed', 'canceled'],
        'accepted' => ['in_progress', 'waiting', 'resolved', 'closed', 'canceled'],
        'in_progress' => ['waiting', 'resolved', 'closed', 'canceled'],
        'waiting' => ['in_progress', 'resolved', 'closed', 'canceled'],
        'resolved' => ['in_progress', 'closed', 'canceled'],
        'closed' => [],
        'canceled' => [],
    ];

    private function allowedTargets(string $from): array
    {
        $targets = self::TRANSITIONS[$from] ?? [];
        $statuses = $this->statuses->map();

        return array_values(array_filter(
            $targets,
            static fn (string $code): bool => isset($statuses[$code]) && (bool) $statuses[$code]['is_active']
        ));
    }

    private function transitionTargets(array $user, array $capabilities, array $request, bool $isManager): array
    {
        if (!$this->canTransition($user, $capabilities, $request)) {
            return [];
        }

        if (!$isManager) {
            return ['canceled'];
        }

        return $this->allowedTargets((string) $request['status_id']);
    }

    private function requireCapability(array $capabilities, string $capability): void
    {
        if (!in_array($capability, $capabilities, true)) {
            throw new HttpException(403, 'forbidden', 'Недостаточно прав');
        }
    }

    private function assertVersion(?int $version, array $request): void
    {
        if ($version === null) {
            throw new HttpException(422, 'version_required', 'Не указана версия заявки — обновите страницу и повторите');
        }

        if ($version !== (int) $request['version']) {
            throw new HttpException(409, 'version_conflict', 'Заявка изменена другим пользователем, обновите страницу');
        }
    }

    private function mapRequest(array $row): array
    {
        return [
            'id' => (int) $row['ID'],
            'number' => (string) ($row['number'] ?? ''),
            'subject' => (string) $row['subject'],
            'body' => (string) ($row['body'] ?? ''),
            'status' => [
                'code' => (string) $row['status_id'],
                'title' => (string) ($row['status_title'] ?? ''),
                'color' => (string) ($row['status_color'] ?? ''),
                'is_final' => (bool) ($row['status_is_final'] ?? false),
            ],
            'priority' => (int) $row['priority'],
            'client' => [
                'id' => (int) $row['client_id'],
                'name' => (string) ($row['client_name'] ?? ''),
                'email' => (string) ($row['client_email'] ?? ''),
                'phone' => (string) ($row['client_phone'] ?? ''),
                'inn' => (string) ($row['client_inn'] ?? ''),
            ],
            'manager' => $row['manager_id'] !== null
                ? ['id' => (int) $row['manager_id'], 'name' => (string) ($row['manager_name'] ?? '')]
                : null,
            'items_count' => (int) ($row['items_count'] ?? 0),
            'due_at' => $row['due_at'],
            'is_overdue' => (bool) ($row['is_overdue'] ?? false),
            'first_response_at' => $row['first_response_at'],
            'resolved_at' => $row['resolved_at'],
            'closed_at' => $row['closed_at'],
            'version' => (int) $row['version'],
            'created_at' => (string) $row['created_at'],
            'updated_at' => (string) $row['updated_at'],
        ];
    }

    private function mapHistory(array $row, bool $isStaff): array
    {
        return [
            'id' => (int) $row['id'],
            'user' => [
                'id' => (int) $row['user_id'],
                'name' => (string) $row['user_name'],
                'level' => (int) $row['user_level'],
                'position' => (string) ($row['user_position'] ?? ''),
            ],
            'from' => $row['from_status_id'] !== null
                ? ['code' => (string) $row['from_status_id'], 'title' => (string) ($row['from_title'] ?? '')]
                : null,
            'to' => $row['to_status_id'] !== null
                ? ['code' => (string) $row['to_status_id'], 'title' => (string) ($row['to_title'] ?? '')]
                : null,
            'comment' => $isStaff ? (string) ($row['comment'] ?? '') : '',
            'created_at' => (string) $row['created_at'],
        ];
    }

    private function mapComment(array $row): array
    {
        return [
            'id' => (int) $row['id'],
            'user' => [
                'id' => (int) $row['user_id'],
                'name' => (string) $row['user_name'],
                'level' => (int) $row['user_level'],
            ],
            'body' => (string) $row['body'],
            'is_internal' => (bool) $row['is_internal'],
            'created_at' => (string) $row['created_at'],
        ];
    }

    private function isManagerRole(array $capabilities): bool
    {
        return in_array('requests.transition', $capabilities, true)
            || in_array('requests.view.all', $capabilities, true);
    }

    private function mapActivity(array $row): array
    {
        return [
            'id' => (int) $row['id'],
            'type' => [
                'code' => (string) $row['type_code'],
                'title' => (string) $row['title'],
            ],
            'user' => [
                'id' => (int) $row['user_id'],
                'name' => (string) $row['user_name'],
                'level' => (int) $row['user_level'],
                'position' => (string) ($row['user_position'] ?? ''),
            ],
            'body' => (string) ($row['body'] ?? ''),
            'is_internal' => $row['is_internal'] !== null
                ? (bool) $row['is_internal']
                : ((string) ($row['audience'] ?? 'all') === 'manager'),
            'manual' => $row['audience'] !== null,
            'attachment' => $row['attachment_id'] !== null && $row['attachment_name'] !== null
                ? [
                    'id' => (int) $row['attachment_id'],
                    'name' => (string) $row['attachment_name'],
                    'size' => (int) ($row['attachment_size'] ?? 0),
                    'mime' => (string) ($row['attachment_mime'] ?? ''),
                ]
                : null,
            'created_at' => (string) $row['created_at'],
        ];
    }

    private function mapAssignment(array $row): array
    {
        return [
            'id' => (int) $row['id'],
            'from' => $row['from_manager_id'] !== null
                ? ['id' => (int) $row['from_manager_id'], 'name' => (string) ($row['from_name'] ?? '')]
                : null,
            'to' => $row['to_manager_id'] !== null
                ? ['id' => (int) $row['to_manager_id'], 'name' => (string) ($row['to_name'] ?? '')]
                : null,
            'user' => [
                'id' => (int) $row['user_id'],
                'name' => (string) $row['user_name'],
            ],
            'comment' => (string) ($row['comment'] ?? ''),
            'created_at' => (string) $row['created_at'],
        ];
    }
}
