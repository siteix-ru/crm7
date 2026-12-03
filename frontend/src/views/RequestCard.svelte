<script lang="ts">
  import { onMount, tick } from 'svelte';
  import { ApiError, downloadFromApi } from '../lib/api/client';
  import { conversionFactor, qtyMin, qtyStep, roundToStep, toStorage } from '../lib/qty';
  import { listMessages, markThreadRead, sendMessage } from '../lib/api/chat';
  import {
    addActivity,
    assignRequest,
    claimRequest,
    getRequest,
    listActivityTypes,
    listManagers,
    listStatuses,
    transitionRequest,
    updateRequestItems,
    updateRequestMeta,
    type CreateRequestItem
  } from '../lib/api/requests';
  import type {
    ActivityType,
    ChatMessage,
    ClientCard,
    ManagerItem,
    RequestAttachment,
    RequestDetail,
    RequestItemRow,
    RequestStatus
  } from '../lib/api/types';
  import { getClientCard } from '../lib/api/clients';
  import ItemsPicker from '../lib/components/requests/ItemsPicker.svelte';
  import {
    deleteAttachment,
    downloadAttachment,
    listAttachments,
    uploadAttachment
  } from '../lib/api/attachments';
  import { router } from '../lib/router.svelte';
  import { withReturnTo } from '../lib/navigation-context';
  import { auth } from '../lib/stores/auth.svelte';
  import { appSettings } from '../lib/stores/app-settings.svelte';
  import StatusBadge from '../lib/components/StatusBadge.svelte';
  import Button from '../lib/components/ui/Button.svelte';
  import Icon from '../lib/components/ui/Icon.svelte';
  import Modal from '../lib/components/ui/Modal.svelte';
  import Spinner from '../lib/components/ui/Spinner.svelte';
  import LogoLoader from '../lib/components/ui/LogoLoader.svelte';
  import Input from '../lib/components/ui/Input.svelte';
  import Select from '../lib/components/ui/Select.svelte';
  import SortDialog from '../lib/components/ui/SortDialog.svelte';
  import EmptyState from '../lib/components/ui/EmptyState.svelte';
  import PageToolbar from '../lib/components/layout/PageToolbar.svelte';
  import ToolbarMenu from '../lib/components/layout/ToolbarMenu.svelte';
  import {
    getRequestLotState,
    issueStockLots,
    listStockLots,
    reverseStockIssue,
    type RequestLotState
  } from '../lib/api/stock-lots';
  import { formatLotQuantity } from '../lib/stocks/lot-format';
  import { formatDate, formatDateTime, formatPrice, formatSize, priorityLabel } from '../lib/format';
  import { sortItems, type ItemsSortKey } from '../lib/items-sort';

  interface Props {
    id: number;
  }

  let { id }: Props = $props();

  let detail = $state<RequestDetail | null>(null);
  let statuses = $state<RequestStatus[]>([]);
  let managers = $state<ManagerItem[]>([]);
  let loading = $state(true);
  let error = $state('');
  let actionError = $state('');
  let busy = $state(false);

  // Состояние партий загружается отдельно и не блокирует карточку заявки.
  let lotState = $state<RequestLotState | null>(null);
  let lotLoading = $state(false);
  let lotError = $state('');
  let lotsBusy = $state(false);
  let lotCodes = $state(new Map<number, string>());
  type LotMode = 'issue' | 'return';
  let lotModal = $state<{ mode: LotMode } | null>(null);
  let lotIssueLevelId = $state(0);
  let lotIssueQuantity = $state('');
  let lotIssueKey = $state('');
  let lotReturnIssue = $state<RequestLotState['issues'][number] | null>(null);
  let lotReturnQuantity = $state('');
  let lotReturnKey = $state('');

  type LotIssue = RequestLotState['issues'][number];

  const showPrices = $derived(detail !== null && detail.prices?.enabled === true);
  const totalQuantity = $derived(
    detail ? detail.items.reduce((sum, item) => sum + Number(item.quantity || 0), 0) : 0
  );
  const totalQuantityText = $derived(
    totalQuantity.toLocaleString('ru-RU', { maximumFractionDigits: 3 })
  );
  const descriptionLong = $derived((detail?.request.body.length ?? 0) > 400);

  let targetStatus = $state('');
  let transitionComment = $state('');
  const tabFromUrl = router.current.query.get('tab');
  let cardTab = $state<CardTab>(isCardTab(tabFromUrl) ? tabFromUrl : 'request');

  function isCardTab(value: string | null): value is CardTab {
    return value === 'request' || value === 'client' || value === 'comments' || value === 'chat' || value === 'files';
  }

  function syncTabUrl(tab: CardTab): void {
    const params = new URLSearchParams(router.current.query.toString());
    params.set('tab', tab);
    // Смена таба не создаёт дублирующих записей истории.
    router.navigate(`${router.current.path}?${params.toString()}`, true);
  }

  function isTabAllowed(tab: CardTab): boolean {
    if (!detail) {
      return false;
    }

    if (tab === 'client') {
      return isStaff;
    }

    if (tab === 'comments') {
      return detail.can.comment || detail.can.activity;
    }

    return true;
  }

  async function loadStatuses(): Promise<void> {
    if (statusesLoading) {
      return;
    }

    statusesLoading = true;

    try {
      statuses = await listStatuses();
      statusesError = false;
    } catch {
      statuses = [];
      statusesError = true;
    } finally {
      statusesLoading = false;
    }
  }

  async function loadManagers(): Promise<void> {
    if (managersLoading) {
      return;
    }

    managersLoading = true;

    try {
      const data = await listManagers();
      managers = data.items;
      managersError = false;
    } catch {
      managers = [];
      managersError = true;
    } finally {
      managersLoading = false;
    }
  }

  $effect(() => {
    const fromUrl = router.current.query.get('tab');

    if (!isCardTab(fromUrl) || fromUrl === cardTab || !detail) {
      return;
    }

    if (!isTabAllowed(fromUrl)) {
      cardTab = 'request';
      syncTabUrl('request');
      return;
    }

    void openCardTab(fromUrl);
  });

  const cardReturnFrom = $derived(
    `${router.current.path}${router.current.query.toString() ? `?${router.current.query.toString()}` : ''}`
  );

  let helperOpen = $state(false);
  let helperToggleEl = $state<HTMLButtonElement | null>(null);
  let helperEl = $state<HTMLDivElement | null>(null);
  let statusOpen = $state(false);
  let transferOpen = $state(false);
  let hideEventFromClient = $state(true);
  let actionNotice = $state('');
  let statusesError = $state(false);
  let managersError = $state(false);
  let statusesLoading = $state(false);
  let managersLoading = $state(false);
  let lastExternalNoticeVersion = 0;
  let activityTypes = $state<ActivityType[]>([]);

  type HistoryItem = {
    kind: 'comment' | 'activity' | 'status';
    id: number;
    at: string;
    user: { id: number; name: string };
    title: string;
    body: string;
    clientVisible: boolean;
    attachment: { id: number; name: string; size: number } | null;
  };

  const historyFeed = $derived.by((): HistoryItem[] => {
    if (!detail) return [];

    const items: HistoryItem[] = [
      ...detail.comments.map((comment) => ({
        kind: 'comment' as const,
        id: comment.id,
        at: comment.created_at,
        user: comment.user,
        title: 'Комментарий',
        body: comment.body,
        clientVisible: !comment.is_internal,
        attachment: null
      })),
      ...detail.activities.map((activity) => ({
        kind: 'activity' as const,
        id: activity.id,
        at: activity.created_at,
        user: activity.user,
        title: activity.type.title,
        body: activity.body,
        clientVisible: !activity.is_internal,
        attachment: activity.attachment
      })),
      ...detail.history.map((event) => ({
        kind: 'status' as const,
        id: event.id,
        at: event.created_at,
        user: event.user,
        title:
          event.from && event.to && event.from.code !== event.to.code
            ? `Статус: ${event.from.title} → ${event.to.title}`
            : 'Статус изменён',
        body: event.comment,
        clientVisible: true,
        attachment: null
      }))
    ];

    return items.sort((a, b) => (a.at === b.at ? b.id - a.id : a.at < b.at ? 1 : -1));
  });

  const historyCount = $derived(historyFeed.length);
  let chatUnread = $state(0);

  let textEditOpen = $state(false);
  let priorityEditOpen = $state(false);
  let dueEditOpen = $state(false);
  let metaPriority = $state(2);
  let metaDue = $state('');
  let metaBusy = $state(false);

  let subjectDraft = $state('');
  let bodyDraft = $state('');
  let textEditComment = $state('');
  let priorityEditComment = $state('');
  let dueEditComment = $state('');

  let itemModalOpen = $state(false);
  let itemModalId = $state(0);
  let itemModalName = $state('');
  let itemModalUnit = $state('');
  let itemModalQty = $state(1);
  let itemModalStep = $state(0.001);
  let itemModalMin = $state(0.001);
  let itemModalError = $state('');
  let expandedItems = $state<Set<number>>(new Set());
  let descriptionExpanded = $state(false);
  let viewsExpanded = $state(false);

  let deleteOpen = $state(false);
  let deleteItemId = $state(0);
  let deleteItemName = $state('');
  let deleteComment = $state('');
  let fileDeleteOpen = $state(false);
  let fileToDelete = $state<RequestAttachment | null>(null);

  async function focusAfterRemoval(selector: string): Promise<void> {
    await tick();
    document.querySelector<HTMLElement>(selector)?.focus();
  }

  function qtyText(item: RequestItemRow): string {
    // Показываем количество в единице продажи, если она отличается от единицы хранения
    // (docs/quantity-units-spec.md, Фаза 2).
    const unitStorage = item.unit_storage || item.unit;
    const unitSale = item.unit_sale || unitStorage;
    const useSale = unitSale !== unitStorage && item.quantity_sale !== null && item.quantity_sale !== undefined;
    const quantity = useSale ? Number(item.quantity_sale) : item.quantity;
    const unit = useSale ? unitSale : unitStorage;
    const value = quantity.toLocaleString('ru-RU', { maximumFractionDigits: 3 });

    return unit ? `${value} ${unit}` : value;
  }

  function toggleItemDescription(itemId: number): void {
    const next = new Set(expandedItems);

    if (next.has(itemId)) {
      next.delete(itemId);
    } else {
      next.add(itemId);
    }

    expandedItems = next;
  }

  function openItemModal(item: RequestItemRow): void {
    const storageUnit = item.unit_storage || item.unit;
    const saleUnit = item.unit_sale || storageUnit;
    const useSale = saleUnit !== storageUnit && item.quantity_sale !== null && item.quantity_sale !== undefined;

    itemModalId = item.id;
    itemModalName = item.name;
    itemModalUnit = useSale ? saleUnit : storageUnit;
    itemModalQty = useSale ? Number(item.quantity_sale) : item.quantity;
    itemModalStep = qtyStep(item as never);
    itemModalMin = qtyMin(item as never);
    itemModalError = '';
    itemModalOpen = true;
  }

  function changeItemQty(delta: number): void {
    const step = itemModalStep;
    const min = itemModalMin;
    const next = Number(itemModalQty ?? 0) + delta * step;

    itemModalQty = roundToStep(Math.max(min, next), step, min);
  }

  function itemPayload(overrides: Map<number, number>, skipId = 0): CreateRequestItem[] {
    if (!detail) {
      return [];
    }

    return detail.items
      .filter((item) => item.id !== skipId)
      .map((item) => {
        const storageUnit = item.unit_storage || item.unit;
        const saleUnit = item.unit_sale || storageUnit;
        const base: CreateRequestItem = {
          warehouse_id: item.warehouse_id,
          warehouse_name: item.warehouse_name,
          stock_level_id: item.stock_level_id,
          name: item.name,
          unit: storageUnit,
          description: item.description,
          quantity: item.quantity
        };

        if (!overrides.has(item.id)) {
          return base;
        }

        // Значение из модала задано в единице продажи: отправляем и её, и
        // каноническое количество в единице хранения (docs/quantity-units-spec.md).
        const quantitySale = Number(overrides.get(item.id));

        if (saleUnit !== storageUnit) {
          return {
            ...base,
            quantity: toStorage(quantitySale, conversionFactor(item)),
            quantity_sale: quantitySale,
            unit_sale: saleUnit
          };
        }

        return { ...base, quantity: quantitySale };
      })
      .filter((item) => item.quantity > 0);
  }

  async function applyItems(
    items: CreateRequestItem[],
    comment = '',
    version = detail?.request.version ?? 0
  ): Promise<boolean> {
    if (!detail || busy) {
      return false;
    }

    busy = true;
    actionError = '';

    try {
      detail = await updateRequestItems(id, items, version, comment);
      actionNotice = 'Состав обновлён';

      return true;
    } catch (cause) {
      handleActionError(cause, 'Не удалось изменить состав');

      return false;
    } finally {
      busy = false;
    }
  }

  let pickerVersion = 0;

  async function persistItems(
    items: CreateRequestItem[],
    version = detail?.request.version ?? 0
  ): Promise<boolean> {
    if (!detail || busy) {
      return false;
    }

    busy = true;
    actionError = '';

    try {
      detail = await updateRequestItems(id, items, version, '');
      actionNotice = 'Состав обновлён';

      return true;
    } catch (cause) {
      handleActionError(cause, 'Не удалось изменить состав');

      return false;
    } finally {
      busy = false;
    }
  }

  function itemsMatchDetail(items: CreateRequestItem[]): boolean {
    if (!detail) {
      return false;
    }

    // Сравниваем в терминах единицы продажи (как показывает подборщик),
    // иначе любая позиция с unit_sale != unit_storage считалась бы изменённой.
    const pick = (item: {
      name: string;
      unit: string;
      quantity: number;
      warehouse_id: number | null;
      warehouse_name: string;
      description?: string;
      stock_level_id?: number | null;
    }) => ({
      name: item.name,
      unit: item.unit,
      quantity: Number(item.quantity),
      warehouse_id: item.warehouse_id,
      warehouse_name: item.warehouse_name,
      description: item.description ?? '',
      stock_level_id: item.stock_level_id ?? null
    });

    const current = detail.items.map((item) => {
      const storageUnit = item.unit_storage || item.unit;
      const saleUnit = item.unit_sale || storageUnit;
      const useSale = saleUnit !== storageUnit && item.quantity_sale !== null && item.quantity_sale !== undefined;

      return pick({
        name: item.name,
        unit: useSale ? saleUnit : storageUnit,
        quantity: useSale ? Number(item.quantity_sale) : item.quantity,
        warehouse_id: item.warehouse_id,
        warehouse_name: item.warehouse_name,
        description: item.description,
        stock_level_id: item.stock_level_id
      });
    });

    return JSON.stringify(current) === JSON.stringify(items.map(pick));
  }

  async function applyPickerItems(items: CreateRequestItem[]): Promise<boolean> {
    const version = pickerVersion || detail?.request.version || 0;
    itemRows = items;

    if (itemsMatchDetail(items)) {
      return true;
    }

    return persistItems(items, version);
  }

  function closePicker(): void {
    pickerOpen = false;
  }

  async function saveItemQty(): Promise<void> {
    if (busy) {
      return;
    }

    const rawQuantity = String(itemModalQty ?? '').trim();
    itemModalError = '';

    if (rawQuantity === '') {
      itemModalError = 'Укажите количество';
      return;
    }

    let quantity = Number(rawQuantity.replace(',', '.'));

    if (!Number.isFinite(quantity) || quantity <= 0) {
      itemModalError = 'Количество должно быть больше нуля';
      return;
    }

    // per-item qty_min/qty_step (docs/quantity-units-spec.md); сервер перепроверит.
    const current = detail?.items.find((i) => i.id === itemModalId);
    if (current) {
      quantity = roundToStep(quantity, qtyStep(current as never), qtyMin(current as never));
    }

    const ok = await applyItems(itemPayload(new Map([[itemModalId, quantity]])));

    if (ok) {
      itemModalOpen = false;
    }
  }

  function removeItem(item: RequestItemRow): void {
    deleteItemId = item.id;
    deleteItemName = item.name;
    deleteComment = '';
    deleteOpen = true;
  }

  async function confirmDelete(): Promise<void> {
    if (busy) {
      return;
    }

    const ok = await applyItems(itemPayload(new Map(), deleteItemId), deleteComment.trim());

    if (ok) {
      deleteOpen = false;
      void focusAfterRemoval('.items-card button');
    }
  }

  function cancelDelete(): void {
    deleteOpen = false;
  }
  const priorityOptions: { value: number; label: string }[] = [
    { value: 1, label: 'Низкий' },
    { value: 2, label: 'Обычный' },
    { value: 3, label: 'Высокий' }
  ];
  let itemsSort = $state('natural');
  let itemsSortOpen = $state(false);
  let copyOpen = $state(false);

  const sortDialogFields = [
    { field: 'name', label: 'Название' },
    { field: 'warehouse', label: 'Склад' },
    { field: 'qty', label: 'Количество' }
  ];

  let itemRows = $state<CreateRequestItem[]>([]);
  let pickerOpen = $state(false);

  const isStaff = $derived(auth.level >= 10);

  // Бэкенд может отдавать признак партийного учёта в позициях; поле пока не
  // гарантировано контрактом, поэтому читаем его защитно.
  function isLotTrackedItem(item: RequestItemRow): boolean {
    const flags = item as unknown as { track_lots?: boolean | number | string; TRACK_LOTS?: boolean | number | string };
    const value = flags.track_lots ?? flags.TRACK_LOTS;

    return value === true || value === 1 || value === '1' || value === 'true';
  }

  const showLotsCard = $derived(
    detail !== null
    && (detail.items.some(isLotTrackedItem) || (lotState?.levels.length ?? 0) > 0)
  );
  const lotsRequestOpen = $derived(
    detail !== null && !detail.can.closed && !detail.request.status.is_final
  );
  const canEditLots = $derived(isStaff && auth.can('stocks.edit'));
  const lotIssueLevel = $derived(
    lotState?.levels.find((level) => level.stock_level_id === lotIssueLevelId) ?? null
  );

  /** Сравнение десятичных строк без float: API хранит DECIMAL(20,5). */
  function compareLotDecimals(left: string, right: string): number | null {
    const parse = (raw: string): { units: bigint; scale: number } | null => {
      const text = String(raw ?? '').trim().replace(/\s/g, '').replace(',', '.');

      if (!/^\d+(?:\.\d+)?$/.test(text)) {
        return null;
      }

      const [whole, fraction = ''] = text.split('.');

      return { units: BigInt(whole + fraction), scale: fraction.length };
    };
    const a = parse(left);
    const b = parse(right);

    if (a === null || b === null) {
      return null;
    }

    const scale = Math.max(a.scale, b.scale);
    const av = a.units * 10n ** BigInt(scale - a.scale);
    const bv = b.units * 10n ** BigInt(scale - b.scale);

    return av < bv ? -1 : av > bv ? 1 : 0;
  }

  function isValidLotQuantity(raw: string, limit: string): boolean {
    const positive = compareLotDecimals(raw, '0');
    const withinLimit = compareLotDecimals(raw, limit);

    return positive === 1 && (withinLimit === -1 || withinLimit === 0);
  }

  function newIdempotencyKey(): string {
    return typeof crypto !== 'undefined' && 'randomUUID' in crypto
      ? crypto.randomUUID()
      : `lot-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  }

  let transferTarget = $state(0);
  let transferComment = $state('');

  let attachments = $state<RequestAttachment[]>([]);
  const TAB_LABELS: Record<CardTab, string> = {
    request: 'Заявка',
    client: 'Клиент',
    comments: 'История',
    chat: 'Чат',
    files: 'Файлы'
  };
  const TAB_ICONS: Record<CardTab, string> = {
    request: 'overview',
    client: 'clients',
    comments: 'history',
    chat: 'chat',
    files: 'files'
  };
  const currentTabLabel = $derived(TAB_LABELS[cardTab]);
  const currentTabCount = $derived(
    cardTab === 'request'
      ? (detail?.items.length ?? 0)
      : cardTab === 'comments'
        ? historyCount
        : cardTab === 'chat'
          ? chatUnread
          : cardTab === 'files'
            ? attachments.length
            : 0
  );

  const cardMenuItems = $derived.by(() => {
    type Item = {
      id: string;
      label: string;
      icon?: string;
      radio?: boolean;
      checked?: boolean;
      count?: number;
      separator?: boolean;
      dialog?: boolean;
      disabled?: boolean;
      onclick: () => void;
    };
    const noop = (): void => {};
    const items: Item[] = [
      {
        id: 'back',
        label: 'Назад к списку',
        icon: 'arrow-left',
        onclick: () => router.navigate(withReturnTo('/requests', cardReturnFrom))
      },
      { id: 'sep-nav', label: '', separator: true, onclick: noop }
    ];

    if (detail) {
      const tabs: CardTab[] = ['request'];

      if (isStaff) {
        tabs.push('client');
      }

      if (detail.can.comment || detail.can.activity) {
        tabs.push('comments');
      }

      tabs.push('chat', 'files');

      for (const tab of tabs) {
        const count =
          tab === 'request'
            ? detail.items.length
            : tab === 'comments'
              ? historyCount
              : tab === 'chat'
                ? chatUnread
                : tab === 'files'
                  ? attachments.length
                  : 0;

        items.push({
          id: `tab-${tab}`,
          label: TAB_LABELS[tab],
          icon: TAB_ICONS[tab],
          radio: true,
          checked: cardTab === tab,
          count: count > 0 ? count : undefined,
          onclick: () => void openCardTab(tab)
        });
      }

      items.push({ id: 'sep-actions', label: '', separator: true, onclick: noop });

      if (detail.can.edit_text) {
        items.push({
          id: 'text',
          label: 'Название и описание',
          icon: 'edit',
          dialog: true,
          onclick: openTextEdit
        });
      }

      if (detail.can.meta) {
        items.push({
          id: 'priority',
          label: 'Приоритет',
          icon: 'sort',
          dialog: true,
          onclick: openPriorityEdit
        });
        items.push({
          id: 'due',
          label: 'Срок',
          icon: 'calendar',
          dialog: true,
          onclick: openDueEdit
        });
      }

      if (detail.can.assign) {
        items.push({
          id: 'manager',
          label: 'Изменить менеджера',
          icon: 'user',
          dialog: true,
          onclick: openTransfer
        });
      }

      if (appSettings.salesEnabled && auth.can('requests.create')) {
        items.push({ id: 'copy', label: 'Копировать заявку', icon: 'copy', dialog: true, onclick: openCopy });
      }

      if (canEditLots && lotsRequestOpen && showLotsCard) {
        items.push({
          id: 'lots',
          label: 'Оформить списание партий',
          icon: 'tags',
          dialog: true,
          disabled: busy || lotsBusy || (lotState?.levels.length ?? 0) === 0,
          onclick: openLotIssue
        });
      }

      if (detail.can.claim) {
        items.push({
          id: 'claim',
          label: 'Взять в работу',
          icon: 'check-circle',
          disabled: busy,
          onclick: claim
        });
      }

      if (detail.can.transition_to.length > 0) {
        items.push({
          id: 'status',
          label: 'Изменить статус',
          icon: 'history',
          dialog: true,
          onclick: openStatus
        });
      }
    }

    return items;
  });

  let clientCard = $state<ClientCard | null>(null);
  let clientLoading = $state(false);
  let clientError = $state('');
  let uploading = $state(false);
  let uploadFile = $state<File | null>(null);
  let uploadInternal = $state(true);
  let fileComment = $state('');
  let fileCommentOpen = $state(false);

  let eventSubject = $state('');
  let eventComment = $state('');

  const eventPresets = $derived(activityTypes.filter((type) => type.code !== 'custom'));

  const eventTypeCode = $derived.by(() => {
    const normalized = eventSubject.trim().toLowerCase();

    if (normalized !== '') {
      const preset = eventPresets.find(
        (type) => type.title.trim().toLowerCase() === normalized
      );

      if (preset) {
        return preset.code;
      }
    }

    return 'custom';
  });

  const canSaveEvent = $derived.by(() => {
    if (!detail || eventSubject.trim() === '') return false;

    return !(eventTypeCode.startsWith('other') && eventComment.trim().length < 3);
  });

  let chatLoading = $state(false);
  let chatSeq = 0;
  let chatBusy = $state(false);
  let chatBody = $state('');
  let chatMessages = $state<ChatMessage[]>([]);
  let chatListEl = $state<HTMLDivElement | null>(null);

  type CardTab = 'request' | 'client' | 'comments' | 'chat' | 'files';

  const AUTO_REFRESH_MS = 15000;
  let loadSeq = 0;
  let autoRefreshBusy = false;

  onMount(() => {
    void loadStatuses();
    void loadManagers();
    void load().then(() => {
      if (!detail) {
        return;
      }

      if (!isTabAllowed(cardTab)) {
        cardTab = 'request';
        syncTabUrl('request');
        return;
      }

      void openCardTab(cardTab);
    });
    void listActivityTypes()
      .then((data) => {
        activityTypes = data;
      })
      .catch(() => {
        activityTypes = [];
      });

    const timer = window.setInterval(() => {
      void autoRefresh();
    }, AUTO_REFRESH_MS);
    const onFocus = (): void => {
      void autoRefresh();
    };
    const onVisibility = (): void => {
      if (document.visibilityState === 'visible') {
        void autoRefresh();
      }
    };

    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVisibility);

    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  });

  onMount(() => {
    const onPointerDown = (event: PointerEvent): void => {
      if (!helperOpen) {
        return;
      }

      const target = event.target;

      if (!(target instanceof Node)) {
        return;
      }

      if (helperEl?.contains(target) || helperToggleEl?.contains(target)) {
        return;
      }

      helperOpen = false;
    };
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape' && helperOpen) {
        helperOpen = false;
        helperToggleEl?.focus();
      }
    };

    document.addEventListener('pointerdown', onPointerDown, true);
    document.addEventListener('keydown', onKeyDown);

    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true);
      document.removeEventListener('keydown', onKeyDown);
    };
  });

  async function load(options: { silent?: boolean; force?: boolean } = {}): Promise<void> {
    const silent = options.silent === true;
    const force = options.force === true;
    const seq = ++loadSeq;
    const detailRef = detail;
    const previousVersion = detail?.request.version ?? null;
    const lotAbort = new AbortController();

    if (!silent) {
      loading = true;
      error = '';
    }

    try {
      const data = await getRequest(id);

      if (seq !== loadSeq) {
        return;
      }

      if (silent && detail !== detailRef) {
        return;
      }

      if (silent && !force && !autoRefreshAllowed()) {
        return;
      }

      if (silent && previousVersion !== null && data.request.version < previousVersion) {
        return;
      }

      detail = data;
      chatUnread = detail.chat.unread ?? 0;
      void loadLotData(id, seq, lotAbort.signal);

      if (
        silent
        && !force
        && previousVersion !== null
        && data.request.version > previousVersion
        && data.request.version !== lastExternalNoticeVersion
      ) {
        lastExternalNoticeVersion = data.request.version;

        if (actionError === '') {
          actionNotice = 'Заявка обновлена: есть изменения от других пользователей';
        }
      }

      try {
        const attachmentData = await listAttachments(id);

        if (seq === loadSeq) {
          attachments = attachmentData.items;
        }
      } catch {
        if (seq === loadSeq) {
          attachments = [];
        }
      }

      error = '';
    } catch (cause) {
      if (seq !== loadSeq) {
        return;
      }

      if (silent && !(cause instanceof ApiError && cause.status === 404)) {
        return;
      }

      if (cause instanceof ApiError && cause.status === 404) {
        detail = null;
        attachments = [];
        lotState = null;
        lotError = '';
        error = 'Заявка удалена или недоступна';
        return;
      }

      error = cause instanceof ApiError ? cause.message : 'Не удалось загрузить заявку';
    } finally {
      if (seq !== loadSeq) {
        lotAbort.abort();
      }

      if (seq === loadSeq && !silent) {
        loading = false;
      }
    }
  }

  async function loadLotCodes(signal: AbortSignal): Promise<void> {
    try {
      const data = await listStockLots({ per_page: 200 }, signal);
      const codes = new Map<number, string>();

      for (const lot of data.items) {
        codes.set(lot.id, lot.lot_code);
      }

      if (!signal.aborted) {
        lotCodes = codes;
      }
    } catch {
      // Справочник кодов партий необязателен: карточка должна открываться без него.
    }
  }

  async function loadLotData(requestId: number, seq: number, signal: AbortSignal): Promise<void> {
    lotLoading = true;
    lotError = '';

    try {
      const [state] = await Promise.all([
        getRequestLotState(requestId, signal),
        loadLotCodes(signal)
      ]);

      if (seq !== loadSeq || signal.aborted) {
        return;
      }

      lotState = state;
    } catch (cause) {
      if (seq !== loadSeq || signal.aborted) {
        return;
      }

      lotState = null;
      lotError = cause instanceof ApiError ? cause.message : 'Не удалось загрузить партии';
    } finally {
      if (seq === loadSeq && !signal.aborted) {
        lotLoading = false;
      }
    }
  }

  function retryLotLoad(): void {
    void load({ silent: true, force: true });
  }

  function anyModalOpen(): boolean {
    return statusOpen
      || textEditOpen
      || priorityEditOpen
      || dueEditOpen
      || transferOpen
      || itemModalOpen
      || deleteOpen
      || fileDeleteOpen
      || itemsSortOpen
      || copyOpen
      || pickerOpen
      || lotModal !== null;
  }

  function autoRefreshAllowed(): boolean {
    if (document.visibilityState === 'hidden') {
      return false;
    }

    if (loading || busy || lotsBusy || uploading || chatBusy || chatLoading) {
      return false;
    }

    return !anyModalOpen();
  }

  async function autoRefresh(): Promise<void> {
    if (autoRefreshBusy || !autoRefreshAllowed()) {
      return;
    }

    autoRefreshBusy = true;

    try {
      await load({ silent: true });

      if (cardTab === 'chat' && detail && detail.chat.thread_id > 0) {
        const loaded = await loadChat(true);

        if (loaded && chatUnread > 0) {
          const lastId = chatMessages.reduce((max, message) => Math.max(max, message.id), 0);

          if (lastId > 0) {
            try {
              await markThreadRead(detail.chat.thread_id, lastId);
              chatUnread = 0;
            } catch {
              // Игнорируем
            }
          }
        }
      }
    } finally {
      autoRefreshBusy = false;
    }
  }

  function closeActionModals(): void {
    statusOpen = false;
    textEditOpen = false;
    priorityEditOpen = false;
    dueEditOpen = false;
    transferOpen = false;
    itemModalOpen = false;
    deleteOpen = false;
    fileDeleteOpen = false;
    fileToDelete = null;
    itemsSortOpen = false;
    copyOpen = false;
    pickerOpen = false;
    lotModal = null;
  }

  function handleActionError(cause: unknown, fallback: string): void {
    if (cause instanceof ApiError) {
      if (cause.status === 409) {
        actionError = cause.code === 'version_conflict'
          ? 'Заявка изменена другим пользователем. Проверьте новые данные и повторите действие — введённое сохранено.'
          : cause.message;
        void load({ silent: true, force: true }).then(() => {
          if (detail) {
            pickerVersion = detail.request.version;
          }
        });
        return;
      }

      if (cause.status === 404) {
        detail = null;
        attachments = [];
        error = 'Заявка удалена или недоступна';
        return;
      }

      actionError = cause.message;
      return;
    }

    actionError = fallback;
  }

  function openLotIssue(): void {
    lotIssueLevelId = lotState?.levels[0]?.stock_level_id ?? 0;
    lotIssueQuantity = '';
    lotIssueKey = newIdempotencyKey();
    actionError = '';
    lotModal = { mode: 'issue' };
  }

  function openLotReturn(issue: LotIssue): void {
    lotReturnIssue = issue;
    lotReturnQuantity = '';
    lotReturnKey = newIdempotencyKey();
    actionError = '';
    lotModal = { mode: 'return' };
  }

  function normalizedLotQuantity(raw: string): string {
    return raw.trim().replace(',', '.');
  }

  async function submitLotIssue(): Promise<void> {
    if (lotsBusy || detail === null || lotIssueLevel === null) {
      return;
    }

    if (!isValidLotQuantity(lotIssueQuantity, lotIssueLevel.reserved)) {
      return;
    }

    lotsBusy = true;
    actionError = '';

    try {
      const result = await issueStockLots(
        detail.request.id,
        normalizedLotQuantity(lotIssueQuantity),
        lotIssueKey.trim()
      );
      const notice = result.already_applied
        ? 'Операция уже была применена'
        : 'Списание выполнено';

      await load({ silent: true, force: true });
      lotModal = null;
      actionNotice = notice;
    } catch (cause) {
      handleActionError(cause, 'Не удалось списать партии');
    } finally {
      lotsBusy = false;
    }
  }

  async function submitLotReturn(): Promise<void> {
    if (lotsBusy || lotReturnIssue === null) {
      return;
    }

    if (!isValidLotQuantity(lotReturnQuantity, lotReturnIssue.remaining_quantity)) {
      return;
    }

    lotsBusy = true;
    actionError = '';

    try {
      const result = await reverseStockIssue(
        lotReturnIssue.id,
        normalizedLotQuantity(lotReturnQuantity),
        lotReturnKey.trim()
      );
      const notice = result.already_applied
        ? 'Операция уже была применена'
        : 'Возврат выполнен';

      await load({ silent: true, force: true });
      lotModal = null;
      actionNotice = notice;
    } catch (cause) {
      handleActionError(cause, 'Не удалось вернуть партии');
    } finally {
      lotsBusy = false;
    }
  }

  function onUploadFileSelected(event: Event): void {
    const input = event.target as HTMLInputElement;
    uploadFile = input.files?.[0] ?? null;
    input.value = '';
  }

  function fileExtension(name: string): string {
    const parts = name.split('.');

    if (parts.length < 2) {
      return 'FILE';
    }

    const extension = (parts.pop() ?? '').toUpperCase();

    return extension.length > 4 ? extension.slice(0, 4) : extension;
  }

  function onFileDrop(event: DragEvent): void {
    event.preventDefault();
    uploadFile = event.dataTransfer?.files?.[0] ?? null;
  }

  function openFileComment(): void {
    fileCommentOpen = true;
  }

  function closeFileComment(): void {
    fileCommentOpen = false;
    fileComment = '';
  }

  async function submitFileUpload(event: SubmitEvent): Promise<void> {
    event.preventDefault();

    if (!detail || !uploadFile || uploading) return;

    uploading = true;
    actionError = '';

    try {
      const isInternal = isStaff ? uploadInternal : false;
      const list = await uploadAttachment(id, uploadFile, isInternal, fileComment.trim());
      attachments = list.items;
      uploadFile = null;
      uploadInternal = true;
      fileComment = '';
      fileCommentOpen = false;
      actionNotice = isInternal ? 'Внутренний файл загружен' : 'Файл загружен';
    } catch (cause) {
      actionError = cause instanceof ApiError ? cause.message : 'Не удалось загрузить файл';
    } finally {
      uploading = false;
    }
  }

  function requestFileDelete(attachment: RequestAttachment): void {
    fileToDelete = attachment;
    fileDeleteOpen = true;
  }

  async function confirmFileDelete(): Promise<void> {
    if (!fileToDelete || busy) {
      return;
    }

    const attachment = fileToDelete;
    busy = true;
    actionError = '';

    try {
      await deleteAttachment(attachment.id);
      attachments = attachments.filter((item) => item.id !== attachment.id);
      fileDeleteOpen = false;
      fileToDelete = null;
      actionNotice = 'Файл удалён';
      void focusAfterRemoval('.files-upload-card button');
    } catch (cause) {
      actionError = cause instanceof ApiError ? cause.message : 'Не удалось удалить файл';
    } finally {
      busy = false;
    }
  }

  function cancelFileDelete(): void {
    if (busy) {
      return;
    }

    fileDeleteOpen = false;
    fileToDelete = null;
  }

  async function downloadFile(attachment: RequestAttachment): Promise<void> {
    actionError = '';

    try {
      await downloadAttachment(attachment.id, attachment.name);
    } catch (cause) {
      actionError = cause instanceof ApiError ? cause.message : 'Не удалось скачать файл';
    }
  }

  async function claim(): Promise<void> {
    if (busy) {
      return;
    }

    busy = true;
    actionError = '';

    try {
      detail = await claimRequest(id);
      actionNotice = 'Заявка взята в работу';
    } catch (cause) {
      handleActionError(cause, 'Не удалось взять заявку');
    } finally {
      busy = false;
    }
  }

  function openTransfer(): void {
    if (!detail?.can.assign) {
      return;
    }

    transferTarget = 0;
    transferComment = '';
    transferOpen = true;
  }

  function toLocalInput(value: string | null): string {
    if (!value) {
      return '';
    }

    const date = new Date(value.replace(' ', 'T'));

    if (Number.isNaN(date.getTime())) {
      return '';
    }

    const pad = (part: number): string => String(part).padStart(2, '0');

    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
  }

  function openTextEdit(): void {
    if (!detail) {
      return;
    }

    subjectDraft = detail.request.subject;
    bodyDraft = detail.request.body;
    textEditComment = '';
    actionError = '';
    textEditOpen = true;
  }

  async function saveTextEdit(): Promise<void> {
    if (!detail || metaBusy) {
      return;
    }

    const subject = subjectDraft.trim();

    if (subject === '') {
      actionError = 'Название заявки не может быть пустым';
      return;
    }

    const comment = textEditComment.trim();
    const changed = subject !== detail.request.subject || bodyDraft.trim() !== detail.request.body;

    if (comment !== '' && [...comment].length < 3) {
      actionError = 'Комментарий слишком короткий — минимум 3 символа';
      return;
    }

    metaBusy = true;
    actionError = '';

    try {
      detail = await updateRequestMeta(
        id,
        { subject, body: bodyDraft.trim(), comment },
        detail.request.version
      );
      textEditOpen = false;
      actionNotice = changed
        ? 'Название и описание обновлены'
        : comment !== ''
          ? 'Комментарий добавлен в историю'
          : 'Изменений нет';
    } catch (cause) {
      handleActionError(cause, 'Не удалось обновить название и описание');
    } finally {
      metaBusy = false;
    }
  }

  function openPriorityEdit(): void {
    if (!detail) {
      return;
    }

    metaPriority = detail.request.priority;
    priorityEditComment = '';
    actionError = '';
    priorityEditOpen = true;
  }

  async function savePriorityEdit(): Promise<void> {
    if (!detail || metaBusy) {
      return;
    }

    const comment = priorityEditComment.trim();
    const changed = metaPriority !== detail.request.priority;

    if (comment !== '' && [...comment].length < 3) {
      actionError = 'Комментарий слишком короткий — минимум 3 символа';
      return;
    }

    metaBusy = true;
    actionError = '';

    try {
      detail = await updateRequestMeta(
        id,
        { priority: metaPriority, comment },
        detail.request.version
      );
      priorityEditOpen = false;
      actionNotice = changed
        ? 'Приоритет обновлён'
        : comment !== ''
          ? 'Комментарий добавлен в историю'
          : 'Изменений нет';
    } catch (cause) {
      handleActionError(cause, 'Не удалось изменить приоритет');
    } finally {
      metaBusy = false;
    }
  }

  function openDueEdit(): void {
    if (!detail) {
      return;
    }

    metaDue = toLocalInput(detail.request.due_at);
    dueEditComment = '';
    actionError = '';
    dueEditOpen = true;
  }

  async function saveDueEdit(): Promise<void> {
    if (!detail || metaBusy) {
      return;
    }

    if (metaDue === '') {
      actionError = 'Срок заявки нельзя очистить — укажите новую дату';
      return;
    }

    const comment = dueEditComment.trim();
    const changed = metaDue !== toLocalInput(detail.request.due_at);

    if (!changed && comment === '') {
      dueEditOpen = false;
      return;
    }

    if ([...comment].length < 3) {
      actionError = 'Укажите комментарий (не менее 3 символов)';
      return;
    }

    metaBusy = true;
    actionError = '';

    try {
      detail = await updateRequestMeta(
        id,
        { due_at: metaDue, comment },
        detail.request.version
      );
      dueEditOpen = false;
      actionNotice = changed
        ? 'Срок обновлён'
        : 'Комментарий добавлен в историю';
    } catch (cause) {
      handleActionError(cause, 'Не удалось изменить срок');
    } finally {
      metaBusy = false;
    }
  }

  async function submitTransition(event: SubmitEvent): Promise<void> {
    event.preventDefault();

    if (!detail || busy) return;

    busy = true;
    actionError = '';

    try {
      detail = await transitionRequest(id, targetStatus, transitionComment, detail.request.version);
      targetStatus = '';
      transitionComment = '';
      statusOpen = false;
      actionNotice = 'Статус изменён';
    } catch (cause) {
      handleActionError(cause, 'Не удалось сменить статус');
    } finally {
      busy = false;
    }
  }

  function openStatus(): void {
    if (!detail) {
      return;
    }

    targetStatus = '';
    transitionComment = '';
    statusOpen = true;
  }

  const selectableStatuses = $derived(
    statuses.filter((status) => (detail?.can.transition_to ?? []).includes(status.code))
  );

  const transferableManagers = $derived(
    managers.filter((manager) => manager.id !== detail?.request.manager?.id)
  );

  const statusDialogAnnouncement = $derived(
    statusesError ? 'Не удалось загрузить статусы.' : actionError
  );
  const managerDialogAnnouncement = $derived(
    managersError
      ? 'Не удалось загрузить менеджеров.'
      : managers.length === 0
        ? 'Нет доступных менеджеров.'
        : actionError
  );

  async function submitTransfer(): Promise<void> {
    if (!detail || busy) return;

    busy = true;
    actionError = '';

    try {
      detail = await assignRequest(
        id,
        transferTarget,
        transferComment,
        detail.request.version
      );
      transferTarget = 0;
      transferComment = '';
      transferOpen = false;
      actionNotice = 'Заявка передана';
    } catch (cause) {
      handleActionError(cause, 'Не удалось передать заявку');
    } finally {
      busy = false;
    }
  }

  function returnToPrevious(): void {
    if (detail?.previous_manager) {
      transferTarget = detail.previous_manager.id;
    }
  }

  function openCopy(): void {
    copyOpen = true;
  }

  function confirmCopy(): void {
    copyOpen = false;
    router.navigate(withReturnTo(`/requests/new?copy=${id}`, cardReturnFrom));
  }

  function openItemsSort(): void {
    itemsSortOpen = true;
  }

  function applyItemsSort(terms: string[]): void {
    itemsSort = terms.join(',') || 'natural';
    itemsSortOpen = false;
  }

  function openPicker(): void {
    if (!detail) {
      return;
    }

    pickerVersion = detail.request.version;
    itemRows = detail.items.map((item) => {
      const storageUnit = item.unit_storage || item.unit;
      const saleUnit = item.unit_sale || storageUnit;
      const useSale = saleUnit !== storageUnit && item.quantity_sale !== null && item.quantity_sale !== undefined;

      return {
        name: item.name,
        unit: useSale ? saleUnit : storageUnit,
        quantity: useSale ? Number(item.quantity_sale) : item.quantity,
        warehouse_id: item.warehouse_id,
        warehouse_name: item.warehouse_name,
        description: item.description,
        stock_level_id: item.stock_level_id,
        unit_sale: item.unit_sale ?? undefined,
        unit_storage: item.unit_storage ?? undefined,
        conversion_factor: item.conversion_factor ?? undefined,
        price_unit: item.price_unit ?? null
      };
    });
    pickerOpen = true;
  }

  async function scrollChatToBottom(smooth = false): Promise<void> {
    await tick();

    if (!chatListEl) {
      return;
    }

    chatListEl.scrollTo({
      top: chatListEl.scrollHeight,
      behavior: smooth ? 'smooth' : 'auto'
    });
  }

  async function loadChat(silent = false): Promise<boolean> {
    if (!detail || detail.chat.thread_id <= 0) {
      return false;
    }

    const seq = ++chatSeq;
    const followBottom =
      !chatListEl ||
      chatListEl.scrollHeight - chatListEl.clientHeight - chatListEl.scrollTop <= 24;

    if (!silent) {
      chatLoading = true;
    }

    try {
      const data = await listMessages(detail.chat.thread_id, 0, id);

      if (seq !== chatSeq) {
        return false;
      }

      chatMessages = data.items;

      if (silent && followBottom) {
        void scrollChatToBottom();
      }

      return true;
    } catch (cause) {
      if (seq !== chatSeq) {
        return false;
      }

      if (!silent) {
        actionError = cause instanceof ApiError ? cause.message : 'Не удалось загрузить сообщения';
      }

      return false;
    } finally {
      if (!silent) {
        chatLoading = false;
      }
    }
  }

  async function loadClientCard(): Promise<void> {
    if (!detail || !isStaff || clientLoading || clientCard !== null) {
      return;
    }

    clientLoading = true;
    clientError = '';

    try {
      clientCard = await getClientCard(detail.request.client.id);
    } catch (cause) {
      clientError = cause instanceof ApiError ? cause.message : 'Не удалось загрузить данные клиента';
    } finally {
      clientLoading = false;
    }
  }

  async function openCardTab(next: CardTab): Promise<void> {
    cardTab = next;
    syncTabUrl(next);

    if (next === 'client') {
      await loadClientCard();
    }

    if (next === 'chat') {
      const loaded = await loadChat();
      await scrollChatToBottom();

      if (loaded && detail && detail.chat.thread_id > 0 && chatUnread > 0) {
        const lastId = chatMessages.reduce((max, message) => Math.max(max, message.id), 0);

        if (lastId > 0) {
          try {
            await markThreadRead(detail.chat.thread_id, lastId);
            chatUnread = 0;
          } catch {
            // Игнорируем
          }
        }
      }
    }
  }

  async function sendChat(event: SubmitEvent): Promise<void> {
    event.preventDefault();

    if (!detail || !chatBody.trim() || chatBusy) {
      return;
    }

    chatBusy = true;
    actionError = '';

    try {
      await sendMessage(detail.chat.thread_id, chatBody.trim(), [], id);
      chatBody = '';
      actionNotice = 'Сообщение отправлено';
      await loadChat();
      await scrollChatToBottom(true);
    } catch (cause) {
      handleActionError(cause, 'Не удалось отправить сообщение');
    } finally {
      chatBusy = false;
    }
  }

  async function downloadChatFile(attachmentId: number, name: string): Promise<void> {
    try {
      await downloadFromApi(`/chat/attachments/${attachmentId}`, name);
    } catch (cause) {
      actionError = cause instanceof ApiError ? cause.message : 'Не удалось скачать файл';
    }
  }

  function resetEventForm(): void {
    eventSubject = '';
    eventComment = '';
    hideEventFromClient = true;
  }

  async function saveEvent(event: SubmitEvent): Promise<void> {
    event.preventDefault();

    if (!detail || !canSaveEvent || busy) return;

    busy = true;
    actionError = '';

    const isInternal = detail.can.comment_internal ? hideEventFromClient : false;

    try {
      detail = await addActivity(id, {
        type: eventTypeCode,
        subject: eventSubject.trim(),
        body: eventComment.trim(),
        isInternal
      });

      actionNotice = 'Событие добавлено';
      resetEventForm();
    } catch (cause) {
      handleActionError(cause, 'Не удалось добавить событие');
    } finally {
      busy = false;
    }
  }

</script>

<section class="page page-wide">
  {#snippet modalError()}
    {#if actionError}
      <div class="alert modal-error">{actionError}</div>
    {/if}
  {/snippet}

  <PageToolbar actionsLabel="Действия с заявкой">
    {#snippet title()}
      {#if detail}
        <span class="req-id">{detail.request.number}</span>
        <span class="req-date"> · {formatDate(detail.request.created_at)}</span>
      {:else}
        Заявка
      {/if}
    {/snippet}

    {#snippet actions()}
      <ToolbarMenu
        label="Разделы и действия заявки"
        items={cardMenuItems}
        triggerLabel={detail ? currentTabLabel : 'Заявка'}
        triggerIcon={detail ? TAB_ICONS[cardTab] : 'overview'}
        triggerCount={currentTabCount > 0 ? currentTabCount : undefined}
        menuAlign="end"
      />
    {/snippet}
  </PageToolbar>

  {#if detail}
    <div class="request-identity">
      <h2 class="request-subject">{detail.request.subject}</h2>

      <p class="request-client">{detail.request.client.name}</p>

      <div class="hero-badges request-statuses">
          <span class="status-chip" aria-label={`Статус: ${detail.request.status.title}`}>
            <StatusBadge title={detail.request.status.title} color={detail.request.status.color} />
          </span>
        {#if detail.request.is_overdue}
          <span class="overdue-badge">Просрочена</span>
        {/if}
      </div>
    </div>
  {/if}

  {#if actionError}
    <div class="alert" role={anyModalOpen() ? undefined : 'alert'}>
      <span class="alert-icon"><Icon name="close-circle" size={16} /></span>
      <span>{actionError}</span>
      <button
        type="button"
        class="notify-close"
        aria-label="Закрыть уведомление"
        onclick={() => (actionError = '')}
      >
        <Icon name="close" size={14} />
      </button>
    </div>
  {/if}

  <div class="sr-only" role="status" aria-live="polite">{actionNotice}</div>

  {#if detail?.can.closed}
    <div class="closed-banner" role="status">
      <Icon name="info" size={16} />
      <span>Заявка закрыта — изменение данных и добавление событий недоступны.</span>
    </div>
  {/if}

  {#if actionNotice}
    <div class="notice">
      <span class="notice-icon"><Icon name="check-circle" size={16} /></span>
      <span>{actionNotice}</span>
      <button
        type="button"
        class="notify-close"
        aria-label="Закрыть уведомление"
        onclick={() => (actionNotice = '')}
      >
        <Icon name="close" size={14} />
      </button>
    </div>
  {/if}

  {#if loading}
    <div class="center"><LogoLoader size={30} label="Загружаем данные…" /></div>
  {:else if error}
    <div class="alert" role="alert">
      <span class="alert-icon"><Icon name="close-circle" size={16} /></span>
      <span>{error}</span>
    </div>
    <div class="row">
      <Button variant="ghost" onclick={() => router.navigate('/requests')}>
        К списку заявок
      </Button>
    </div>
  {:else if detail}
    {#snippet eventItem(item: HistoryItem)}
      <div class="discussion-item">
        <span class="di-icon" class:activity={item.kind !== 'comment'}>
          <Icon
            name={item.kind === 'comment' ? 'comments' : item.kind === 'status' ? 'history' : 'check-circle'}
            size={14}
          />
        </span>
        <div class="di-main">
          <div class="di-head">
            <span class="di-kind" class:activity={item.kind !== 'comment'}>{item.title}</span>
            {#if isStaff && item.kind !== 'status' && item.clientVisible}
              <span class="di-shared" title="Доступно клиенту">Клиенту</span>
            {/if}
            <span class="di-author">{item.user.name}</span>
            <span class="di-time">{formatDateTime(item.at)}</span>
          </div>
          {#if item.body}
            <div class="di-body">{item.body}</div>
          {/if}
          {#if item.attachment}
            {@const attachment = item.attachment}
            <button
              type="button"
              class="file-link event-file-link"
              onclick={() => void downloadAttachment(attachment.id, attachment.name)}
            >
              <Icon name="files" size={14} />
              {attachment.name} ({formatSize(attachment.size)})
            </button>
          {/if}
        </div>
      </div>
    {/snippet}

    {#snippet historyAssignments(requestDetail: RequestDetail)}
      {#if requestDetail.assignments.length === 0}
        <EmptyState icon="user" title="Передач пока не было" />
      {:else}
        <ul class="assignments">
          {#each requestDetail.assignments as record (record.id)}
            <li>
              <div class="t-head">
                <strong>{record.user.name}</strong>
                <span class="a-route">
                  {record.from?.name ?? 'нет'} → {record.to?.name ?? 'поиск менеджера'}
                </span>
                <span class="t-date">{formatDateTime(record.created_at)}</span>
              </div>
              {#if record.comment}
                <div class="t-comment">{record.comment}</div>
              {/if}
            </li>
          {/each}
        </ul>
      {/if}
    {/snippet}

    {#snippet historyViews(requestDetail: RequestDetail)}
      {#if requestDetail.views.length === 0}
        <EmptyState icon="view" title="Заявку ещё никто не открывал" />
      {:else}
        <ul class="assignments">
          {#each (viewsExpanded ? requestDetail.views : requestDetail.views.slice(0, 8)) as view (view.id)}
            <li>
              <div class="t-head">
                <strong>{view.user.name}</strong>
                <span class="t-date">{formatDateTime(view.created_at)}</span>
              </div>
            </li>
          {/each}
        </ul>
        {#if requestDetail.views.length > 8}
          <button
            type="button"
            class="link-btn"
            aria-expanded={viewsExpanded}
            onclick={() => (viewsExpanded = !viewsExpanded)}
          >
            {viewsExpanded ? 'Свернуть' : `Показать все (${requestDetail.views.length})`}
          </button>
        {/if}
      {/if}
    {/snippet}

    {#snippet eventComposer()}
      {#if !detail?.can.closed}
      <div class="card event-composer-card">
        <div class="card-head event-card-head">
          <h2>Новое событие</h2>
          <button
            type="button"
            class="helper-toggle"
            title="Подсказка"
            aria-label="Подсказка по событиям"
            aria-expanded={helperOpen}
            aria-controls="event-helper"
            bind:this={helperToggleEl}
            onclick={() => (helperOpen = !helperOpen)}
          >
            <Icon name="info" size={16} />
          </button>

          {#if helperOpen}
            <div class="event-helper" id="event-helper" bind:this={helperEl}>
              <div class="event-helper-head">
                <Icon name="info" size={15} />
                <span>Как добавить событие</span>
              </div>
              <ul>
                <li>Тема обязательна, текстовый комментарий — при необходимости.</li>
                <li>Тему можно выбрать из подсказок или ввести свою.</li>
                <li>Для темы «Другое» нужен комментарий от 3 символов.</li>
                {#if detail?.can.comment_internal}
                  <li>«Не доступно клиенту» скрывает событие от клиента.</li>
                {:else if detail?.can.comment}
                  <li>Ваши события видны клиенту.</li>
                {:else}
                  <li>Ваши события видны сотрудникам.</li>
                {/if}
              </ul>
            </div>
          {/if}
        </div>

        <p class="event-composer-hint">
          Запись в истории заявки. Описание будет добавлено к событию.
        </p>

        <form class="form composer" onsubmit={saveEvent}>
          <label class="field">
            <span>Тема</span>
            <input
              type="text"
              bind:value={eventSubject}
              list="event-topics"
              maxlength="255"
              placeholder="Например: звонок клиенту"
            />
            <datalist id="event-topics">
              {#each eventPresets as preset (preset.code)}
                <option value={preset.title}></option>
              {/each}
            </datalist>
          </label>

          <label class="field">
            <span>Описание</span>
            <textarea
              bind:value={eventComment}
              rows="3"
              aria-label="Описание события"
              placeholder="Описание события (необязательно)"
            ></textarea>
          </label>

          {#if detail?.can.comment_internal}
            <div class="visibility-row">
              <label class="visibility-toggle">
                <input type="checkbox" bind:checked={hideEventFromClient} />
                <span class="visibility-body">
                  <span class="visibility-title">Не доступно клиенту</span>
                  <span class="visibility-hint">
                    {hideEventFromClient
                      ? 'Событие видят только сотрудники'
                      : 'Клиент увидит событие в карточке и чате'}
                  </span>
                </span>
              </label>
            </div>
          {/if}

          <div class="row">
            <Button type="submit" loading={busy} disabled={!canSaveEvent || busy}>
              Сохранить
            </Button>
          </div>
        </form>
      </div>
      {/if}
    {/snippet}

    <div
      class="layout"
      class:single={cardTab === 'chat' || cardTab === 'client' || cardTab === 'files' || cardTab === 'comments'}
      role="region"
      aria-label={`Заявка: ${currentTabLabel}`}
    >
      <div class="main">
    {#if cardTab === 'client'}
      <div class="client-tab">
        {#if clientError}
          <div class="alert" role="alert">{clientError}</div>
        {/if}

        <div class="card">
          <div class="card-head">
            <h2>Клиент</h2>
            <a class="link-btn" href={`#${withReturnTo(`/clients/${detail.request.client.id}`, cardReturnFrom)}`}>
              Открыть карточку →
            </a>
          </div>

          {#if clientLoading && clientCard === null}
            <p class="muted client-loading"><Spinner size={16} /> Загружаем данные клиента…</p>
          {:else}
            <dl class="client-facts">
              <div>
                <dt>Название</dt>
                <dd>{clientCard?.client.company || detail.request.client.name}</dd>
              </div>
              <div>
                <dt>Контактное лицо</dt>
                <dd>
                  {clientCard?.client.name || detail.request.client.name}
                  {#if clientCard?.client.position}
                    <span class="muted"> · {clientCard.client.position}</span>
                  {/if}
                </dd>
              </div>
              <div>
                <dt>ИНН</dt>
                <dd>{clientCard?.client.inn || detail.request.client.inn || '—'}</dd>
              </div>
              <div>
                <dt>Менеджер</dt>
                <dd>{clientCard?.manager?.name ?? detail.request.manager?.name ?? '—'}</dd>
              </div>
              <div>
                <dt>Тип цен</dt>
                <dd>
                  {clientCard && clientCard.client.price_types.length > 0
                    ? clientCard.client.price_types.map((type) => type.title).join(', ')
                    : '—'}
                </dd>
              </div>
              <div>
                <dt>Статус</dt>
                <dd>
                  {clientCard === null
                    ? '—'
                    : clientCard.client.active
                      ? 'Активен'
                      : 'Заблокирован'}
                </dd>
              </div>
            </dl>
          {/if}
        </div>

        <div class="card">
          <div class="card-head">
            <h2>Контакты</h2>
          </div>
          <dl class="client-facts">
            <div>
              <dt>Телефон</dt>
              <dd>
                {#if clientCard?.client.phone || detail.request.client.phone}
                  <a class="side-contact" href={`tel:${clientCard?.client.phone || detail.request.client.phone}`}>
                    {clientCard?.client.phone || detail.request.client.phone}
                  </a>
                {:else}
                  —
                {/if}
              </dd>
            </div>
            <div>
              <dt>E-mail</dt>
              <dd>
                {#if clientCard?.client.email || detail.request.client.email}
                  <a class="side-contact" href={`mailto:${clientCard?.client.email || detail.request.client.email}`}>
                    {clientCard?.client.email || detail.request.client.email}
                  </a>
                {:else}
                  —
                {/if}
              </dd>
            </div>
            <div>
              <dt>Город</dt>
              <dd>{clientCard?.client.city || '—'}</dd>
            </div>
            <div>
              <dt>Адрес</dt>
              <dd>{clientCard?.client.address || '—'}</dd>
            </div>
            {#if clientCard?.client.registered_at}
              <div>
                <dt>Регистрация</dt>
                <dd>{formatDate(clientCard.client.registered_at)}</dd>
              </div>
            {/if}
          </dl>
        </div>

      </div>
    {/if}

    {#if cardTab === 'request'}
      <div class="card items-card">
        <div class="items-head">
          <div class="items-title">
            <h2>Состав заявки</h2>
            {#if detail.items.length > 0}
              <span class="items-meta">
                {detail.items.length} поз. · {totalQuantityText} ед.
              </span>
            {/if}
          </div>

          <div class="items-head-right">
            {#if detail.items.length > 1}
              <button
                type="button"
                class="items-icon-btn"
                class:active={itemsSort !== 'natural'}
                title="Сортировка состава"
                aria-label="Сортировка состава"
                onclick={openItemsSort}
              >
                <Icon name="sort" size={16} />
              </button>
            {/if}

            {#if detail.can.edit_items && detail.items.length > 0}
              <button
                type="button"
                class="items-icon-btn"
                title="Добавить номенклатуру"
                aria-label="Добавить номенклатуру"
                onclick={openPicker}
              >
                <Icon name="plus" size={16} />
              </button>
            {/if}
          </div>
        </div>

        {#if detail.items.length === 0}
          <EmptyState
            icon="cart"
            title="Состав пуст"
            description={detail.can.closed
              ? ''
              : 'Добавьте номенклатуру из склада — цены и остатки подтянутся автоматически.'}
          >
            {#snippet action()}
              {#if detail?.can.edit_items}
                <Button variant="ghost" onclick={openPicker}>
                  <Icon name="plus" size={16} />
                  Добавить из склада
                </Button>
              {/if}
            {/snippet}
          </EmptyState>
        {:else}
          <div class="items-table">
            <div class="it-row it-head" class:prices={showPrices}>
              <span>Название</span>
              <span class="it-qty-col">Количество</span>
              <span class="it-wh">Склад</span>
              {#if showPrices}
                <span class="it-price">Цена</span>
                <span class="it-sum">Сумма</span>
              {/if}
              <span class="it-del-col"></span>
            </div>

            {#each sortItems(detail.items, itemsSort) as item (item.id)}
              <div class="it-row" class:prices={showPrices}>
                <div class="it-name-col">
                  {#if item.description !== ''}
                    <button
                      type="button"
                      class="item-name has-desc"
                      title={expandedItems.has(item.id) ? 'Скрыть описание' : 'Показать описание'}
                      aria-expanded={expandedItems.has(item.id)}
                      onclick={() => toggleItemDescription(item.id)}
                    >
                      <span>{item.name}</span>
                      <Icon name={expandedItems.has(item.id) ? 'arrow-up' : 'arrow-down'} size={12} />
                    </button>

                    {#if expandedItems.has(item.id)}
                      <div class="it-desc">{item.description}</div>
                    {/if}
                  {:else}
                    <span class="item-name-static">{item.name}</span>
                  {/if}
                </div>

                {#if detail.can.edit_items}
                  <button
                    type="button"
                    class="item-qty"
                    title="Изменить количество"
                    aria-label={`Количество: ${qtyText(item)}`}
                    onclick={() => openItemModal(item)}
                  >
                    <span class="cell-label">Кол-во: </span>{qtyText(item)}
                  </button>
                {:else}
                  <span class="item-qty-static">
                    <span class="cell-label">Кол-во: </span>{qtyText(item)}
                  </span>
                {/if}

                <span class="it-wh" title={item.warehouse_name || ''}>
                  <span class="cell-label">Склад: </span>{item.warehouse_name || '—'}
                </span>

                {#if showPrices}
                  <span class="it-price" class:missing={item.price === null}>
                    <span class="cell-label">Цена: </span>{formatPrice(item.price)}
                  </span>
                  <span class="it-sum">
                    <span class="cell-label">Сумма: </span>{formatPrice(item.sum ?? null)}
                  </span>
                {/if}

                {#if detail.can.edit_items}
                  <button
                    type="button"
                    class="it-del"
                    title="Удалить номенклатуру"
                    aria-label={`Удалить: ${item.name}`}
                    onclick={() => removeItem(item)}
                  >
                    <Icon name="trash" size={14} />
                  </button>
                {:else}
                  <span></span>
                {/if}
              </div>
            {/each}
          </div>

          {#if showPrices}
            <div class="items-total">
              <div class="items-total-meta">
                <span>{detail.items.length} поз.</span>
                <span>{totalQuantityText} ед.</span>
                {#if detail.prices.type}
                  <span>Цены: {detail.prices.type.title.toLowerCase()}</span>
                {/if}
              </div>
              <div class="items-total-sum">
                <span class="muted">Итого</span>
                <strong>{formatPrice(detail.prices.total)}</strong>
              </div>
            </div>
          {/if}
        {/if}
      </div>

      {#if showLotsCard}
        <div class="card lots-card">
          <div class="card-head">
            <h2>Партии и списания</h2>
            {#if lotState && !lotLoading && lotError === ''}
              <span class="items-meta">
                {lotState.levels.length} поз. · {lotState.reservations.length} рез. · {lotState.issues.length} спис.
              </span>
            {/if}
          </div>

          {#if lotLoading && lotState === null}
            <div class="lots-loading"><Spinner size={18} /></div>
          {:else if lotError !== ''}
            <div class="alert" role="alert">
              <span class="alert-icon"><Icon name="close-circle" size={16} /></span>
              <span>{lotError}</span>
              <button type="button" class="link-btn" onclick={retryLotLoad}>Повторить</button>
            </div>
          {:else if lotState === null || (lotState.levels.length === 0 && lotState.reservations.length === 0 && lotState.issues.length === 0)}
            <EmptyState icon="tags" title="По этой заявке партий нет" />
          {:else if lotState}
            {@const state = lotState}
            {@const orphanReservations = state.reservations.filter(
              (reservation) => !state.levels.some(
                (level) => level.stock_level_id === reservation.stock_level_id
              )
            )}

            {#if state.levels.length > 0}
              <div class="lots-levels">
                {#each state.levels as level (level.stock_level_id)}
                  <div class="lot-level">
                    <div class="lot-level-title">
                      <strong>{level.item_name}</strong>
                      <span class="muted">{level.warehouse_name}</span>
                    </div>
                    <div class="lot-level-nums">
                      <span>Доступно: <strong>{formatLotQuantity(level.available)}</strong></span>
                      <span>Зарезервировано: <strong>{formatLotQuantity(level.reserved)}</strong></span>
                    </div>
                  </div>
                {/each}
              </div>
            {/if}

            {#if state.reservations.length > 0}
              <section class="lots-section">
                <h3 class="lots-subtitle">Зарезервировано по партиям</h3>

                {#each state.levels as level (level.stock_level_id)}
                  {@const levelReservations = state.reservations.filter(
                    (reservation) => reservation.stock_level_id === level.stock_level_id
                  )}
                  {#if levelReservations.length > 0}
                    <div class="lots-group">
                      <div class="lots-group-head">
                        <strong>{level.item_name}</strong>
                        <span class="muted">{level.warehouse_name}</span>
                      </div>
                      <div class="lots-table">
                        <div class="lot-row lot-head">
                          <span>Партия</span>
                          <span>Срок годности</span>
                          <span class="lot-qty">Количество</span>
                        </div>
                        {#each levelReservations as reservation (`${reservation.stock_level_id}-${reservation.lot_id}`)}
                          <div class="lot-row">
                            <span class="lot-code">{reservation.lot_code}</span>
                            <span>{reservation.expires_at ? formatDate(reservation.expires_at) : '—'}</span>
                            <span class="lot-qty">{formatLotQuantity(reservation.quantity)}</span>
                          </div>
                        {/each}
                      </div>
                    </div>
                  {/if}
                {/each}

                {#if orphanReservations.length > 0}
                  <div class="lots-group">
                    <div class="lots-group-head">
                      <strong>Прочие партии</strong>
                    </div>
                    <div class="lots-table">
                      <div class="lot-row lot-head">
                        <span>Партия</span>
                        <span>Срок годности</span>
                        <span class="lot-qty">Количество</span>
                      </div>
                      {#each orphanReservations as reservation (reservation.lot_id)}
                        <div class="lot-row">
                          <span class="lot-code">{reservation.lot_code}</span>
                          <span>{reservation.expires_at ? formatDate(reservation.expires_at) : '—'}</span>
                          <span class="lot-qty">{formatLotQuantity(reservation.quantity)}</span>
                        </div>
                      {/each}
                    </div>
                  </div>
                {/if}
              </section>
            {/if}

            {#if state.issues.length > 0}
              <section class="lots-section">
                <h3 class="lots-subtitle">История списаний</h3>
                <div class="lots-table issues-table">
                  <div class="lot-row lot-head issue">
                    <span>Дата</span>
                    <span>Партия</span>
                    <span class="lot-qty">Количество</span>
                    <span class="lot-qty">Возвращено</span>
                    <span class="lot-qty">Остаток</span>
                    <span></span>
                  </div>
                  {#each state.issues as issue (issue.id)}
                    <div class="lot-row issue">
                      <span class="lot-date">{formatDateTime(issue.created_at)}</span>
                      <span class="lot-code">
                        {lotCodes.get(issue.lot_id) ?? issue.lot_code ?? `Партия ${issue.lot_id}`}
                      </span>
                      <span class="lot-qty">{formatLotQuantity(issue.quantity)}</span>
                      <span class="lot-qty">{formatLotQuantity(issue.reversed_quantity)}</span>
                      <span class="lot-qty">{formatLotQuantity(issue.remaining_quantity)}</span>
                      <span class="lot-action">
                        {#if canEditLots && lotsRequestOpen && compareLotDecimals(issue.remaining_quantity, '0') === 1}
                          <button
                            type="button"
                            class="link-btn"
                            disabled={busy || lotsBusy}
                            onclick={() => openLotReturn(issue)}
                          >
                            Вернуть
                          </button>
                        {/if}
                      </span>
                    </div>
                  {/each}
                </div>
              </section>
            {/if}
          {/if}
        </div>
      {/if}
    {/if}

    {#snippet eventList()}
      <div class="card event-list-card">
        <div class="card-head">
          <div class="events-title">
            <h2>История</h2>
            {#if historyCount > 0}
              <span class="events-count" title={`Всего записей: ${historyCount}`}>
                {historyCount}
              </span>
            {/if}
          </div>
        </div>

        {#if historyFeed.length === 0}
          <EmptyState
            icon="history"
            title={detail?.can.closed ? 'Записей нет' : 'Записей пока нет'}
            description={detail?.can.closed ? '' : 'Добавьте событие — оно появится здесь.'}
          />
        {:else}
          <div class="discussion">
            {#each historyFeed as item (`${item.kind}-${item.id}`)}
              {@render eventItem(item)}
            {/each}
          </div>
        {/if}

        {#if detail && isStaff}
          <section class="history-section">
            <h3>Передачи</h3>
            {@render historyAssignments(detail)}
          </section>
        {/if}

        {#if detail && isStaff}
          <section class="history-section">
            <h3>Просмотры</h3>
            {@render historyViews(detail)}
          </section>
        {/if}
      </div>
    {/snippet}

    {#if cardTab === 'comments'}
      {@render eventComposer()}
      {@render eventList()}
    {/if}

    {#if cardTab === 'chat'}
      <div class="card chat-card">
        <div class="card-head">
          <h2>Чат по заявке</h2>
          {#if detail.chat.thread_id > 0}
            <a
              class="link-btn"
              href={`#${withReturnTo(`/chat?thread=${detail.chat.thread_id}`, cardReturnFrom)}`}
            >
              Открыть диалог →
            </a>
          {/if}
        </div>
        <p class="muted chat-hint">
          Заявка {detail.request.number} · переписка с {isStaff ? 'клиентом' : 'менеджером'}
        </p>
        <div class="chat-body">
          {#if chatLoading}
            <div class="center chat-center"><Spinner size={22} /></div>
          {:else if chatMessages.length === 0}
            <EmptyState
              icon="chat"
              title="Сообщений пока нет"
              description={detail.can.closed ? '' : 'Напишите первое сообщение по заявке.'}
            />
          {:else}
            <div
              class="chat-list"
              bind:this={chatListEl}
              role="log"
              aria-label={`Сообщения по заявке ${detail.request.number}`}
            >
              {#each chatMessages as message (message.id)}
                <div class="chat-msg" class:mine={message.is_mine}>
                  <div class="cm-head">
                    <strong>{message.user.name}</strong>
                    <span class="t-date">{formatDateTime(message.created_at)}</span>
                  </div>
                  {#if message.body}
                    <div class="cm-body">{message.body}</div>
                  {/if}
                  {#if message.attachments.length > 0}
                    <div class="cm-files">
                      {#each message.attachments as file (file.id)}
                        <button
                          type="button"
                          class="file-link"
                          onclick={() => void downloadChatFile(file.id, file.name)}
                        >
                          {file.name} ({formatSize(file.size)})
                        </button>
                      {/each}
                    </div>
                  {/if}
                </div>
              {/each}
            </div>
          {/if}
        </div>

        {#if !detail.can.closed}
        {#if detail.chat.can_post}
          <form class="chat-form" onsubmit={sendChat}>
            <textarea
              bind:value={chatBody}
              rows="1"
              maxlength="4000"
              placeholder="Сообщение по заявке"
              aria-label="Сообщение по заявке"
            ></textarea>
            <Button
              type="submit"
              loading={chatBusy}
              disabled={!chatBody.trim()}
              title="Отправить"
              ariaLabel="Отправить"
            >
              {#if !chatBusy}<Icon name="send" size={16} />{/if}
            </Button>
          </form>
        {:else}
          <p class="muted chat-unavailable">Отправка сообщений в этом диалоге недоступна</p>
        {/if}
        {/if}
      </div>
    {/if}

    {#if cardTab === 'files'}
        {#if !detail.can.closed}
        <div class="card files-upload-card">
          <div class="card-head">
            <h2>Добавить файл</h2>
          </div>

          <p class="files-upload-hint">
            В истории появится запись «Прикреплён файл».
            <button type="button" class="link-btn" onclick={() => void openCardTab('comments')}>
              Добавить событие →
            </button>
          </p>

          <form class="form files-upload-form" onsubmit={submitFileUpload}>
            <div class="files-upload-body">
              <div class="files-upload-left">
                {#if uploadFile}
                  <div class="files-selected">
                    <Icon name="files" size={16} />
                    <div class="files-selected-info">
                      <span class="files-selected-name" title={uploadFile.name}>{uploadFile.name}</span>
                      <span class="files-selected-size">{formatSize(uploadFile.size)}</span>
                    </div>
                    <button
                      type="button"
                      class="files-selected-remove"
                      title="Убрать файл"
                      aria-label="Убрать файл"
                      disabled={uploading}
                      onclick={() => (uploadFile = null)}
                    >
                      <Icon name="close" size={14} />
                    </button>
                  </div>
                  <label class="files-replace">
                    <input
                      type="file"
                      accept=".jpg,.jpeg,.png,.webp,.pdf,.xls,.xlsx,.doc,.docx,.txt,.zip,.rar"
                      onchange={onUploadFileSelected}
                      disabled={uploading}
                    />
                    <span>Заменить файл</span>
                  </label>
                {:else}
                  <label
                    class="files-dropzone"
                    ondragover={(event) => event.preventDefault()}
                    ondrop={onFileDrop}
                  >
                    <input
                      type="file"
                      accept=".jpg,.jpeg,.png,.webp,.pdf,.xls,.xlsx,.doc,.docx,.txt,.zip,.rar"
                      onchange={onUploadFileSelected}
                      disabled={uploading}
                    />
                    <span class="files-dropzone-icon"><Icon name="file-plus" size={22} /></span>
                    <span class="files-dropzone-title">Выбрать файл</span>
                    <span class="files-dropzone-hint">
                      или перетащите сюда · PDF, документы, архивы, до 10 МБ
                    </span>
                  </label>
                {/if}
              </div>

              <div class="files-upload-right">
                {#if fileCommentOpen}
                  <label class="field files-comment-field">
                    <textarea
                      bind:value={fileComment}
                      rows="2"
                      maxlength="1000"
                      placeholder="Комментарий к файлу"
                    ></textarea>
                  </label>
                {/if}

                {#if isStaff}
                  <label class="visibility-toggle">
                    <input type="checkbox" bind:checked={uploadInternal} />
                    <span class="visibility-body">
                      <span class="visibility-title">Не доступно клиенту</span>
                      <span class="visibility-hint">
                        {uploadInternal
                          ? 'Файл увидят только сотрудники'
                          : 'Файл будет доступен клиенту'}
                      </span>
                    </span>
                  </label>
                {/if}

                <div class="files-upload-actions">
                  <button
                    type="button"
                    class="link-btn files-comment-toggle"
                    onclick={fileCommentOpen ? closeFileComment : openFileComment}
                  >
                    <Icon name="comments" size={14} />
                    {fileCommentOpen ? 'Убрать комментарий' : 'Добавить комментарий'}
                  </button>

                  {#if uploadFile}
                    <Button type="submit" size="sm" loading={uploading} disabled={uploading}>
                      Загрузить
                    </Button>
                  {/if}
                </div>
              </div>
            </div>
          </form>
        </div>
        {/if}

      <div class="card">
        <div class="card-head">
          <h2>Файлы заявки</h2>
          {#if attachments.length > 0}
            <span class="muted">{attachments.length}</span>
          {/if}
        </div>

        {#if attachments.length === 0}
          <EmptyState
            icon="files"
            title={detail.can.closed ? 'Файлов нет' : 'Файлов пока нет'}
            description={detail.can.closed ? '' : 'Добавьте файл в блоке выше.'}
          />
        {/if}

        <ul class="files">
          {#each attachments as file (file.id)}
            <li>
              <div class="file-type" aria-hidden="true">{fileExtension(file.name)}</div>
              <div class="file-info">
                <div class="file-name-row">
                  <button
                    type="button"
                    class="file-link"
                    title={file.name}
                    onclick={() => void downloadFile(file)}
                  >
                    {file.name}
                  </button>
                  {#if isStaff && file.is_internal}
                    <span class="file-internal">Внутренний</span>
                  {/if}
                </div>
                <span class="file-meta">
                  {formatSize(file.size)} · {file.user.name} · {formatDateTime(file.created_at)}
                </span>
                {#if file.comment}
                  <div class="file-comment">{file.comment}</div>
                {/if}
              </div>
              <div class="file-actions">
                <button
                  type="button"
                  class="file-action"
                  title="Скачать файл"
                  aria-label={`Скачать: ${file.name}`}
                  onclick={() => void downloadFile(file)}
                >
                  <Icon name="download" size={15} />
                </button>
                {#if file.can_delete}
                  <button
                    type="button"
                    class="file-action danger"
                    title="Удалить файл"
                    aria-label={`Удалить: ${file.name}`}
                    disabled={busy}
                    onclick={() => requestFileDelete(file)}
                  >
                    <Icon name="trash" size={15} />
                  </button>
                {/if}
              </div>
            </li>
          {/each}
        </ul>
      </div>

    {/if}

      </div>

      {#if cardTab === 'request'}
      <div class="side">
        {#if cardTab === 'request' && detail.request.body.trim() !== ''}
          <div class="card side-description-card">
            <div class="card-head">
              <h2>Описание</h2>
            </div>
            <div
              class="overview-text side-description-text"
              class:clamped={descriptionLong && !descriptionExpanded}
            >
              {detail.request.body}
            </div>
            {#if descriptionLong}
              <button
                type="button"
                class="link-btn side-description-more"
                onclick={() => (descriptionExpanded = !descriptionExpanded)}
              >
                {descriptionExpanded ? 'Свернуть' : 'Показать полностью'}
              </button>
            {/if}
          </div>
        {/if}

        <div class="card">
            <div class="card-head">
              <h2>Параметры</h2>
            </div>
          <dl class="side-info">
            <div>
              <dt>Менеджер</dt>
              <dd>
                {#if detail.request.manager}
                  {#if isStaff}
                    <a
                      class="manager-link"
                      href={`#${withReturnTo(`/users/${detail.request.manager.id}`, cardReturnFrom)}`}
                    >
                      {detail.request.manager.name}
                    </a>
                  {:else}
                    {detail.request.manager.name}
                  {/if}
                {:else}
                  <span class="muted">Не назначен</span>
                {/if}
              </dd>
            </div>
            <div>
              <dt>Приоритет</dt>
              <dd>{priorityLabel(detail.request.priority)}</dd>
            </div>
            <div>
              <dt>Срок</dt>
              <dd class:overdue-text={detail.request.is_overdue}>
                {#if detail.request.due_at}
                  {formatDateTime(detail.request.due_at)}
                {:else}
                  <span class="muted">Не указан</span>
                {/if}
              </dd>
            </div>
            <div>
              <dt>Создана</dt>
              <dd>{formatDateTime(detail.request.created_at)}</dd>
            </div>
            <div>
              <dt>Обновлена</dt>
              <dd>{formatDateTime(detail.request.updated_at)}</dd>
            </div>
            {#if detail.request.closed_at}
              <div>
                <dt>Закрыта</dt>
                <dd>{formatDateTime(detail.request.closed_at)}</dd>
              </div>
            {/if}
          </dl>
        </div>

      </div>
      {/if}
    </div>

    <Modal
      open={itemModalOpen}
      title="Количество"
      announcement={itemModalError || actionError}
      onclose={() => (itemModalOpen = false)}
    >
      <div class="form">
        {@render modalError()}
        <p class="muted">{itemModalName}</p>

        <div class="qty-box" role="group" aria-label={`Количество: ${itemModalName}`}>
          <button
            type="button"
            class="step"
            title="Уменьшить"
            aria-label="Уменьшить"
            onclick={() => changeItemQty(-1)}
          >
            <Icon name="minus" size={14} />
          </button>
          <input
            class="qty-input"
            type="number"
            inputmode="decimal"
            min="0.001"
            step="any"
            bind:value={itemModalQty}
            aria-label="Количество"
          />
          {#if itemModalUnit}<span class="qty-unit">{itemModalUnit}</span>{/if}
          <button
            type="button"
            class="step"
            title="Увеличить"
            aria-label="Увеличить"
            onclick={() => changeItemQty(1)}
          >
            <Icon name="plus" size={14} />
          </button>
        </div>

        {#if itemModalError}
          <div class="alert modal-error">{itemModalError}</div>
        {/if}

        <div class="modal-actions">
          <Button variant="ghost" disabled={busy} onclick={() => (itemModalOpen = false)}>Отмена</Button>
          <Button loading={busy} onclick={() => void saveItemQty()}>Сохранить</Button>
        </div>
      </div>
    </Modal>

    <Modal
      open={deleteOpen}
      title="Убрать позицию"
      announcement={actionError}
      onclose={() => void cancelDelete()}
    >
      <div class="form">
        {@render modalError()}
        <p class="muted">Убрать «{deleteItemName}» из состава заявки?</p>

        <textarea
          bind:value={deleteComment}
          rows="2"
          aria-label="Комментарий к удалению"
          placeholder="Комментарий (не обязательно)"
        ></textarea>

        <div class="modal-actions">
          <Button variant="ghost" disabled={busy} onclick={() => void cancelDelete()}>Отмена</Button>
          <Button variant="danger" loading={busy} onclick={() => void confirmDelete()}>Удалить</Button>
        </div>
      </div>
    </Modal>

    <Modal
      open={fileDeleteOpen}
      title="Удаление файла"
      announcement={actionError}
      onclose={() => void cancelFileDelete()}
    >
      <div class="form">
        {@render modalError()}
        <p class="muted">
          Удалить файл <strong class="file-delete-name">{fileToDelete?.name}</strong>?
          Это действие нельзя отменить.
        </p>

        <div class="modal-actions">
          <Button variant="ghost" disabled={busy} onclick={() => void cancelFileDelete()}>
            Отмена
          </Button>
          <Button variant="danger" loading={busy} onclick={() => void confirmFileDelete()}>
            Удалить
          </Button>
        </div>
      </div>
    </Modal>

    <SortDialog
      open={itemsSortOpen}
      fields={sortDialogFields}
      sort={itemsSort}
      defaultValue="name_asc"
      onclose={() => (itemsSortOpen = false)}
      onapply={applyItemsSort}
    />

    <Modal open={copyOpen} title="Копировать заявку" onclose={() => (copyOpen = false)}>
      <div class="form">
        <p class="muted">
          Создать новую заявку на основе «{detail.request.number}»? Текущая заявка останется без
          изменений. Перенесутся тема, описание, клиент, приоритет и состав; файлы и история — нет.
        </p>

        <div class="modal-actions">
          <Button variant="ghost" onclick={() => (copyOpen = false)}>Отмена</Button>
          <Button onclick={confirmCopy}>Создать копию</Button>
        </div>
      </div>
    </Modal>

    <Modal
      open={statusOpen}
      title="Изменить статус"
      announcement={statusDialogAnnouncement}
      onclose={() => (statusOpen = false)}
    >
      <div class="form">
        {@render modalError()}
        {#if statusesError}
          <div class="alert modal-error">
            Не удалось загрузить статусы.
            <button type="button" class="link-btn" disabled={statusesLoading} onclick={() => void loadStatuses()}>
              Повторить
            </button>
          </div>
        {:else if detail.can.transition_to.length > 0 && selectableStatuses.length === 0}
          <p class="muted">Нет доступных статусов для перевода.</p>
        {/if}
        <p class="muted">Текущий статус: {detail.request.status.title}</p>

        <form class="form" onsubmit={submitTransition}>
          <Select label="Новый статус" bind:value={targetStatus} disabled={busy}>
            <option value="" disabled>Выберите статус</option>
            {#each selectableStatuses as status}
              <option value={status.code}>{status.title}</option>
            {/each}
          </Select>

          <label class="field">
            <span class="label">Комментарий</span>
            <textarea
              bind:value={transitionComment}
              rows="3"
              aria-label="Комментарий к смене статуса"
              aria-describedby={targetStatus === 'canceled' ? 'cancel-reason-hint' : undefined}
              placeholder="Не обязательно"
            ></textarea>
          </label>

          {#if targetStatus === 'canceled'}
            <p class="muted" id="cancel-reason-hint">
              Для отмены укажите причину — минимум 3 символа.
            </p>
          {/if}

          <div class="modal-actions">
            <Button variant="ghost" disabled={busy} onclick={() => (statusOpen = false)}>
              Отмена
            </Button>
            <Button
              type="submit"
              loading={busy}
              disabled={!targetStatus
                || (targetStatus === 'canceled' && transitionComment.trim().length < 3)}
            >
              Сменить статус
            </Button>
          </div>
        </form>
      </div>
    </Modal>

    <Modal
      open={textEditOpen}
      title="Название и описание"
      size="md"
      announcement={actionError}
      onclose={() => (textEditOpen = false)}
    >
      <div class="form">
        {@render modalError()}
        <label class="field">
          <span>Название</span>
          <input
            type="text"
            bind:value={subjectDraft}
            maxlength="255"
            aria-label="Название заявки"
            placeholder="Коротко: что нужно"
          />
        </label>

        <label class="field">
          <span>Описание</span>
          <textarea
            bind:value={bodyDraft}
            rows="5"
            maxlength="5000"
            aria-label="Описание заявки"
            placeholder="Детали: объект, сроки, количество"
          ></textarea>
        </label>

        <label class="field">
          <span>Комментарий для истории</span>
          <textarea
            bind:value={textEditComment}
            rows="2"
            aria-label="Комментарий к изменению названия и описания"
            placeholder="Не обязательно"
          ></textarea>
        </label>

        <div class="modal-actions">
          <Button variant="ghost" disabled={metaBusy} onclick={() => (textEditOpen = false)}>
            Отмена
          </Button>
          <Button loading={metaBusy} onclick={() => void saveTextEdit()}>Сохранить</Button>
        </div>
      </div>
    </Modal>

    <Modal
      open={priorityEditOpen}
      title="Приоритет заявки"
      announcement={actionError}
      onclose={() => (priorityEditOpen = false)}
    >
      <div class="form">
        {@render modalError()}
        <div class="field">
          <span>Приоритет</span>
          <div class="radio-list">
            {#each priorityOptions as option (option.value)}
              <label class="radio">
                <input type="radio" bind:group={metaPriority} value={option.value} />
                <span>{option.label}</span>
              </label>
            {/each}
          </div>
        </div>

        <label class="field">
          <span>Комментарий для истории</span>
          <textarea
            bind:value={priorityEditComment}
            rows="2"
            aria-label="Комментарий к изменению приоритета"
            placeholder="Не обязательно"
          ></textarea>
        </label>

        <div class="modal-actions">
          <Button variant="ghost" disabled={metaBusy} onclick={() => (priorityEditOpen = false)}>
            Отмена
          </Button>
          <Button loading={metaBusy} onclick={() => void savePriorityEdit()}>Сохранить</Button>
        </div>
      </div>
    </Modal>

    <Modal
      open={dueEditOpen}
      title="Срок заявки"
      announcement={actionError}
      onclose={() => (dueEditOpen = false)}
    >
      <div class="form">
        {@render modalError()}
        <label class="field">
          <span>Срок</span>
          <input type="datetime-local" bind:value={metaDue} aria-label="Срок заявки" />
        </label>

        <label class="field">
          <span>Комментарий для истории</span>
          <textarea
            bind:value={dueEditComment}
            rows="2"
            aria-label="Комментарий к изменению срока"
            placeholder="Обязателен, если срок меняется"
          ></textarea>
        </label>

        <div class="modal-actions">
          <Button variant="ghost" disabled={metaBusy} onclick={() => (dueEditOpen = false)}>
            Отмена
          </Button>
          <Button loading={metaBusy} onclick={() => void saveDueEdit()}>Сохранить</Button>
        </div>
      </div>
    </Modal>

    <Modal
      open={transferOpen}
      title="Изменить менеджера"
      announcement={managerDialogAnnouncement}
      onclose={() => (transferOpen = false)}
    >
      <div class="form">
        {@render modalError()}
        {#if managersError}
          <div class="alert modal-error">
            Не удалось загрузить менеджеров.
            <button type="button" class="link-btn" disabled={managersLoading} onclick={() => void loadManagers()}>
              Повторить
            </button>
          </div>
        {:else if managers.length === 0}
          <p class="muted">Нет доступных менеджеров.</p>
        {:else if transferableManagers.length === 0}
          <p class="muted">Нет других менеджеров для передачи.</p>
        {/if}
        <p class="muted">
          Текущий менеджер: {detail.request.manager?.name ?? 'не назначен'}
        </p>

        <Select label="Новый менеджер" bind:value={transferTarget} disabled={busy}>
          <option value={0} disabled>Выберите менеджера</option>
          {#each transferableManagers as manager}
            <option value={manager.id}>{manager.name}</option>
          {/each}
        </Select>

        <label class="field">
          <span class="label">Комментарий</span>
          <textarea
            bind:value={transferComment}
            rows="2"
            aria-label="Комментарий к передаче"
            placeholder="Пояснение: почему передаёте (обязательно)"
          ></textarea>
        </label>

        {#if detail.previous_manager && detail.previous_manager.id !== detail.request.manager?.id}
          <button
            type="button"
            class="link-btn"
            disabled={busy}
            onclick={returnToPrevious}
          >
            Вернуть: {detail.previous_manager.name}
          </button>
        {/if}

        <div class="modal-actions">
          <Button variant="ghost" disabled={busy} onclick={() => (transferOpen = false)}>
            Отмена
          </Button>
          <Button
            loading={busy}
            disabled={transferTarget <= 0 || transferComment.trim().length < 3}
            onclick={submitTransfer}
          >
            Передать заявку
          </Button>
        </div>
      </div>
    </Modal>

    {#if canEditLots}
      <Modal
        open={lotModal !== null}
        title={lotModal?.mode === 'return' ? 'Вернуть партию' : 'Списание партий'}
        announcement={actionError}
        onclose={() => (lotModal = null)}
      >
        <div class="form">
          {@render modalError()}

          {#if lotModal?.mode === 'issue'}
            <p class="muted">Списание уменьшает зарезервированное количество по выбранной позиции.</p>

            <Select label="Позиция" bind:value={lotIssueLevelId} disabled={lotsBusy}>
              {#each lotState?.levels ?? [] as level (level.stock_level_id)}
                <option value={level.stock_level_id}>
                  {level.item_name} · {level.warehouse_name}
                </option>
              {/each}
            </Select>

            {#if lotIssueLevel}
              <p class="muted lot-limits">
                Зарезервировано: {formatLotQuantity(lotIssueLevel.reserved)} ·
                Доступно: {formatLotQuantity(lotIssueLevel.available)}
              </p>
            {/if}

            <Input
              label="Количество"
              bind:value={lotIssueQuantity}
              inputmode="decimal"
              step="0.00001"
              min="0"
              placeholder="0.00000"
              disabled={lotsBusy}
            />

            <Input
              label="Ключ идемпотентности"
              bind:value={lotIssueKey}
              placeholder="Сгенерированный ключ"
              disabled={lotsBusy}
            />
            <p class="muted">Ключ можно заменить — он защищает от повторного списания.</p>

            <div class="modal-actions">
              <Button variant="ghost" disabled={lotsBusy} onclick={() => (lotModal = null)}>
                Отмена
              </Button>
              <Button
                loading={lotsBusy}
                disabled={lotIssueKey.trim() === '' || !isValidLotQuantity(
                  lotIssueQuantity,
                  lotIssueLevel?.reserved ?? ''
                )}
                onclick={() => void submitLotIssue()}
              >
                Списать
              </Button>
            </div>
          {:else if lotModal?.mode === 'return' && lotReturnIssue}
            {@const issue = lotReturnIssue}
            <p class="muted">
              Партия: {lotCodes.get(issue.lot_id) ?? issue.lot_code ?? `Партия ${issue.lot_id}`}
            </p>
            <p class="muted lot-limits">
              Списано: {formatLotQuantity(issue.quantity)} ·
              Возвращено: {formatLotQuantity(issue.reversed_quantity)} ·
              Остаток: {formatLotQuantity(issue.remaining_quantity)}
            </p>

            <Input
              label="Количество к возврату"
              bind:value={lotReturnQuantity}
              inputmode="decimal"
              step="0.00001"
              min="0"
              placeholder="0.00000"
              disabled={lotsBusy}
            />

            <Input
              label="Ключ идемпотентности"
              bind:value={lotReturnKey}
              placeholder="Сгенерированный ключ"
              disabled={lotsBusy}
            />
            <p class="muted">Ключ можно заменить — он защищает от повторного возврата.</p>

            <div class="modal-actions">
              <Button variant="ghost" disabled={lotsBusy} onclick={() => (lotModal = null)}>
                Отмена
              </Button>
              <Button
                loading={lotsBusy}
                disabled={lotReturnKey.trim() === '' || !isValidLotQuantity(
                  lotReturnQuantity,
                  issue.remaining_quantity
                )}
                onclick={() => void submitLotReturn()}
              >
                Вернуть
              </Button>
            </div>
          {/if}
        </div>
      </Modal>
    {/if}

    <ItemsPicker
      open={pickerOpen}
      items={itemRows}
      clientId={detail.request.client.id}
      priceTypeId={detail.prices.type?.id ?? 0}
      onclose={closePicker}
      onchange={applyPickerItems}
    />
  {/if}
</section>

<style>
  .page {
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
    width: 100%;
    max-width: 1280px;
    margin-inline: auto;
  }

  .layout {
    display: grid;
    grid-template-columns: minmax(0, 1.55fr) minmax(300px, 1fr);
    gap: var(--space-4);
    align-items: start;
  }

  .layout.single {
    grid-template-columns: minmax(0, 1fr);
  }

  .client-tab {
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
  }

  .client-facts {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
    gap: var(--space-3) var(--space-5);
    margin: 0;
  }

  .client-facts div {
    display: flex;
    flex-direction: column;
    gap: 2px;
    min-width: 0;
  }

  .client-facts dt {
    color: var(--muted);
    font-size: var(--font-xs);
  }

  .client-facts dd {
    margin: 0;
    color: var(--text);
    font-size: var(--font-md);
    overflow-wrap: anywhere;
  }

  .client-loading {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    margin: 0;
  }






  .main,
  .side {
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
    min-width: 0;
  }

  @media (max-width: 1180px) {
    .layout {
      grid-template-columns: minmax(0, 1fr);
    }

    /* Блок «Описание»/«Параметры» идёт до состава и ленты истории. */
    .side {
      order: -1;
    }
  }

  .req-id {
    font-variant-numeric: tabular-nums;
  }

  .req-date {
    color: var(--muted);
    font-weight: 400;
    white-space: nowrap;
  }

  .request-identity {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
    margin-top: var(--space-2);
  }

  .request-subject {
    margin: 0;
    font-size: var(--font-lg);
    font-weight: 600;
    line-height: 1.3;
    overflow-wrap: anywhere;
  }

  .request-client {
    margin: 0;
    color: var(--text-description);
    font-size: var(--font-sm);
  }

  .request-statuses {
    margin-top: 2px;
  }

  .status-chip {
    display: inline-flex;
    align-items: center;
    gap: 2px;
    padding: 0;
    border: none;
    background: transparent;
  }

  .hero-badges {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--space-2);
  }

  .overdue-badge {
    padding: 2px 10px;
    border: 1px solid var(--error-border);
    border-radius: 999px;
    background: var(--danger-bg);
    color: var(--danger);
    font-size: var(--font-xs);
    font-weight: 500;
  }


  .notify-close {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 24px;
    height: 24px;
    margin-left: auto;
    padding: 0;
    border: none;
    background: none;
    color: var(--muted);
    cursor: pointer;
  }

  .notify-close:hover {
    color: var(--text);
  }

  .link-btn {
    padding: 0;
    border: none;
    background: none;
    font: inherit;
    font-size: var(--font-sm);
    color: var(--primary);
    cursor: pointer;
    white-space: nowrap;
  }

  .link-btn:hover {
    text-decoration: underline;
  }

  .overview-text {
    color: var(--text);
    font-size: var(--font-md);
    line-height: 1.55;
    white-space: pre-wrap;
  }

  .side-description-text {
    overflow-wrap: anywhere;
  }

  .side-description-text.clamped {
    display: -webkit-box;
    -webkit-line-clamp: 8;
    line-clamp: 8;
    -webkit-box-orient: vertical;
    overflow: hidden;
  }

  .side-description-more {
    align-self: flex-start;
    font-size: var(--font-xs);
  }

  .side-contact {
    text-decoration: none;
  }

  .side-contact:hover {
    color: var(--primary);
  }

  .side-info {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    margin: 0;
  }

  .side-info > div {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-2);
  }

  .side-info dt {
    flex: 0 0 auto;
    color: var(--muted);
    font-size: var(--font-sm);
  }

  .side-info dd {
    flex: 1;
    min-width: 0;
    margin: 0;
    font-size: var(--font-md);
    font-weight: 500;
    text-align: right;
  }



  .manager-link {
    color: inherit;
    text-decoration: none;
    border-bottom: 1px dashed transparent;
  }

  .manager-link:hover {
    color: var(--primary);
    border-bottom-color: var(--primary);
  }

  .notice,
  .alert {
    position: relative;
    z-index: 45;
    display: flex;
    align-items: center;
    gap: var(--space-3);
    padding: 12px 14px;
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
    box-shadow: var(--shadow-sm);
    color: var(--text);
    font-size: var(--font-md);
    font-weight: 500;
  }

  .closed-banner {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    padding: 10px 14px;
    border: 1px solid var(--warning-border, var(--border));
    border-radius: var(--radius-md);
    background: var(--warning-bg, var(--fill-tertiary));
    color: var(--text);
    font-size: var(--font-sm);
  }

  .modal-error {
    font-size: var(--font-sm);
  }

  .notice {
    border-color: var(--success-border);
    background: var(--success-bg);
  }

  .alert {
    border-color: var(--error-border);
    background: var(--danger-bg);
  }

  .notice-icon,
  .alert-icon {
    display: inline-flex;
    flex: 0 0 auto;
    align-items: center;
    justify-content: center;
    width: 24px;
    height: 24px;
    border-radius: var(--radius-pill);
  }

  .notice-icon {
    color: var(--success);
  }

  .alert-icon {
    color: var(--danger);
  }

  .qty-box {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    height: var(--control-height);
    padding: 0 4px;
    border: 1px solid var(--field-border);
    border-radius: var(--radius-sm);
    background: var(--surface);
  }

  .qty-box:focus-within {
    border-color: var(--primary-border);
    box-shadow: inset 0 0 0 2px var(--focus-soft);
  }

  .step {
    display: inline-flex;
    flex: 0 0 auto;
    align-items: center;
    justify-content: center;
    width: 28px;
    height: 28px;
    padding: 0;
    border: none;
    border-radius: var(--radius-xs);
    background: transparent;
    color: var(--text);
    cursor: pointer;
  }

  .step:hover:not(:disabled) {
    background: var(--fill-hover);
    color: var(--primary);
  }

  .modal-actions {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--space-2);
    margin-top: var(--space-3);
  }

  .items-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-2);
  }

  .items-title {
    display: flex;
    align-items: baseline;
    flex-wrap: wrap;
    gap: 2px var(--space-2);
    min-width: 0;
  }

  .items-meta {
    color: var(--muted);
    font-size: var(--font-xs);
    white-space: nowrap;
  }






  .items-icon-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 30px;
    height: 30px;
    padding: 0;
    border: 1px solid transparent;
    border-radius: var(--radius-sm);
    background: none;
    color: var(--muted);
    cursor: pointer;
    transition: color 0.12s ease, background 0.12s ease, border-color 0.12s ease;
  }

  .items-icon-btn:hover {
    border-color: var(--border);
    background: var(--surface);
    color: var(--primary);
  }

  .items-icon-btn.active {
    border-color: var(--border);
    background: var(--primary-bg);
    color: var(--primary);
  }

  .cell-label {
    display: none;
  }

  .items-table {
    display: flex;
    flex-direction: column;
    overflow: visible;
  }

  .items-head-right {
    display: flex;
    align-items: center;
    gap: var(--space-2);
  }

  .it-row {
    display: grid;
    grid-template-columns:
      minmax(0, 2fr) minmax(72px, 0.8fr) minmax(72px, 1fr) 32px;
    min-width: 0;
    align-items: center;
    gap: var(--space-3);
    padding: 8px 12px;
    border-bottom: 1px solid var(--border);
    font-size: var(--font-md);
    transition: background 0.12s ease;
  }

  .it-row.prices {
    grid-template-columns:
      minmax(0, 2.2fr) minmax(64px, 0.8fr) minmax(96px, 1.1fr)
      minmax(72px, 0.8fr) minmax(76px, 0.9fr) 32px;
  }

  .it-row:not(.it-head):hover {
    background: var(--fill-tertiary);
  }

  .it-row:last-child {
    border-bottom: none;
  }

  .it-head {
    color: var(--muted);
    font-size: var(--font-xs);
    border-bottom-width: 2px;
  }

  .it-name-col {
    display: flex;
    flex-direction: column;
    gap: 4px;
    min-width: 0;
  }

  .item-name {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    max-width: 100%;
    padding: 0;
    border: none;
    background: none;
    font: inherit;
    color: inherit;
    text-align: left;
    cursor: pointer;
    overflow-wrap: anywhere;
  }

  .item-name span {
    overflow-wrap: anywhere;
  }

  .item-name.has-desc {
    border-bottom: 1px dashed var(--border);
  }

  .item-name:hover {
    color: var(--primary);
  }

  .item-name-static {
    overflow-wrap: anywhere;
  }

  .it-desc {
    padding: 8px 10px;
    border-radius: var(--radius-sm);
    background: var(--bg);
    color: var(--muted);
    font-size: var(--font-sm);
    white-space: pre-wrap;
  }

  .it-qty-col {
    text-align: right;
  }

  .item-qty,
  .item-qty-static {
    justify-self: end;
    font-weight: 500;
    white-space: nowrap;
  }

  .item-qty {
    padding: 4px 6px;
    border: none;
    border-bottom: 1px dashed var(--primary-border);
    background: none;
    font: inherit;
    font-weight: 500;
    color: var(--text);
    cursor: pointer;
  }

  .item-qty:hover {
    color: var(--primary);
    border-bottom-color: var(--primary);
  }

  .it-wh {
    min-width: 0;
    color: var(--muted);
    font-size: var(--font-xs);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .it-price,
  .it-sum {
    text-align: right;
    white-space: nowrap;
    font-size: var(--font-sm);
    font-variant-numeric: tabular-nums;
  }

  .it-sum {
    font-weight: 600;
  }

  .it-price.missing {
    color: var(--muted);
  }

  .items-total {
    display: flex;
    flex-wrap: wrap;
    align-items: flex-end;
    justify-content: space-between;
    gap: var(--space-3);
    margin-top: var(--space-3);
    padding-top: var(--space-3);
    border-top: 1px solid var(--border);
  }

  .items-total-meta {
    display: flex;
    flex-wrap: wrap;
    gap: 4px var(--space-3);
    color: var(--muted);
    font-size: var(--font-xs);
  }

  .items-total-sum {
    display: flex;
    align-items: baseline;
    gap: var(--space-2);
  }

  .items-total-sum strong {
    font-size: var(--font-lg);
    font-variant-numeric: tabular-nums;
  }

  @media (max-width: 860px) {
    .it-row.prices {
      grid-template-columns:
        minmax(0, 2fr) minmax(64px, 0.8fr)
        minmax(72px, 0.9fr) minmax(76px, 0.9fr) 32px;
      gap: var(--space-2);
    }

    .it-row.prices .it-wh {
      display: none;
    }
  }

  @media (max-width: 760px) {
    .items-table {
      overflow-x: visible;
    }

    .it-head {
      display: none;
    }

    .it-row,
    .it-row.prices {
      grid-template-columns: minmax(0, 1fr) auto 36px;
      gap: 4px var(--space-2);
      min-width: 0;
      padding: var(--space-3) 0;
    }

    .it-row {
      grid-template-areas:
        'name name del'
        'qty qty qty'
        'wh wh wh';
    }

    .it-row.prices {
      grid-template-areas:
        'name name del'
        'qty qty qty'
        'wh wh wh'
        'price sum sum';
    }

    .it-name-col {
      grid-area: name;
    }

    .item-qty,
    .item-qty-static {
      grid-area: qty;
      justify-self: start;
    }

    .cell-label {
      display: inline;
      margin-right: 4px;
      color: var(--muted);
      font-weight: 400;
    }

    .it-wh {
      grid-area: wh;
      display: block;
      min-width: 0;
      overflow: hidden;
      white-space: nowrap;
      text-overflow: ellipsis;
    }

    .it-row.prices .it-wh {
      display: block;
    }

    .it-price {
      grid-area: price;
      min-width: 0;
      text-align: left;
      white-space: normal;
    }

    .it-sum {
      grid-area: sum;
      min-width: 0;
      text-align: right;
      white-space: normal;
    }

    .it-row .it-del {
      grid-area: del;
      align-self: start;
      width: 32px;
      height: 32px;
    }
  }

  .it-del {
    justify-self: end;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 26px;
    height: 26px;
    padding: 0;
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    background: var(--surface);
    color: var(--muted);
    line-height: 1;
    cursor: pointer;
  }

  .it-del:hover {
    border-color: var(--danger);
    color: var(--danger);
  }

  .qty-input {
    flex: 0 0 90px;
    width: 90px;
    padding: 0;
    border: none;
    background: transparent;
    color: var(--text);
    font: inherit;
    font-size: var(--font-md);
    font-variant-numeric: tabular-nums;
    text-align: center;
    outline: none;
    appearance: textfield;
  }

  .qty-input::-webkit-inner-spin-button,
  .qty-input::-webkit-outer-spin-button {
    margin: 0;
    -webkit-appearance: none;
  }

  .qty-unit {
    color: var(--muted);
    font-size: var(--font-sm);
    white-space: nowrap;
  }

  .card {
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
    padding: var(--space-4);
    box-shadow: var(--shadow-sm);
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
  }

  .card-head {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: var(--space-3);
  }

  .chat-card {
    display: flex;
    flex-direction: column;
    height: clamp(360px, calc(100vh - 230px), 760px);
    height: clamp(360px, calc(100dvh - 230px), 760px);
    overflow: hidden;
  }

  .chat-hint {
    flex: 0 0 auto;
    margin-top: -4px;
  }

  .chat-body {
    display: flex;
    flex: 1 1 auto;
    flex-direction: column;
    min-height: 0;
  }

  .chat-card .card-head {
    flex: 0 0 auto;
  }

  .chat-center,


  .chat-list {
    display: flex;
    flex: 1 1 auto;
    flex-direction: column;
    gap: var(--space-3);
    min-height: 0;
    overflow-y: auto;
    padding-right: 6px;
    scrollbar-width: thin;
  }

  .chat-msg {
    padding: var(--space-3);
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
    background: var(--surface);
  }

  .chat-msg.mine {
    background: color-mix(in srgb, var(--primary) 6%, var(--surface));
    border-color: color-mix(in srgb, var(--primary) 30%, var(--border));
  }

  .cm-head {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: var(--space-2);
    margin-bottom: 4px;
  }

  .cm-body {
    white-space: pre-wrap;
    word-break: break-word;
  }

  .cm-files {
    display: flex;
    flex-direction: column;
    gap: 4px;
    margin-top: 6px;
  }

  .chat-form {
    position: sticky;
    bottom: 0;
    z-index: 2;
    display: flex;
    flex: 0 0 auto;
    align-items: flex-end;
    gap: var(--space-2);
    margin-top: 0;
    padding-top: var(--space-3);
    padding-bottom: env(safe-area-inset-bottom);
    border-top: 1px solid var(--border);
    background: var(--surface);
  }

  .chat-form textarea {
    flex: 1 1 auto;
    min-width: 0;
    min-height: 36px;
    max-height: 120px;
    resize: none;
  }

  .chat-form :global(button) {
    flex: 0 0 auto;
    width: 36px;
    height: 36px;
    padding: 0;
  }


  /* Мобильная навигация AppShell показывается до 767 px. */
  @media (max-width: 767px) {
    .chat-card {
      height: auto;
      overflow: visible;
    }

    .chat-list {
      max-height: 50vh;
    }

    .chat-form {
      bottom: calc(64px + env(safe-area-inset-bottom));
    }
  }

  .row {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-2);
  }

  .assignments {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
  }

  .files {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
  }

  .files li {
    display: flex;
    align-items: center;
    gap: var(--space-3);
    padding: var(--space-2) var(--space-3);
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    transition: border-color 0.15s ease, background-color 0.15s ease;
  }

  .files li:hover {
    border-color: var(--border-secondary);
    background: var(--bg);
  }

  .file-type {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    flex: 0 0 auto;
    width: 38px;
    height: 38px;
    border-radius: var(--radius-sm);
    background: var(--primary-bg);
    color: var(--primary);
    font-size: var(--font-xs);
    font-weight: 700;
    letter-spacing: 0.04em;
  }

  .file-info {
    display: flex;
    flex: 1;
    flex-direction: column;
    gap: 2px;
    min-width: 0;
  }

  .file-name-row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
    min-width: 0;
  }

  .file-link {
    max-width: 100%;
    padding: 0;
    border: none;
    background: none;
    color: var(--primary);
    cursor: pointer;
    font-size: var(--font-md);
    font-weight: 500;
    text-align: left;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .file-meta {
    font-size: var(--font-xs);
    color: var(--muted);
  }

  .file-comment {
    margin-top: 4px;
    color: var(--text);
    font-size: var(--font-sm);
    line-height: 1.45;
    white-space: pre-wrap;
  }

  .file-actions {
    display: flex;
    align-items: center;
    flex: 0 0 auto;
    gap: 2px;
  }

  .file-action {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 30px;
    height: 30px;
    padding: 0;
    border: none;
    border-radius: 4px;
    background: transparent;
    color: var(--muted);
    cursor: pointer;
  }

  .file-action:hover:not(:disabled) {
    background: var(--fill-hover);
    color: var(--primary);
  }

  .file-action.danger:hover:not(:disabled) {
    color: var(--danger);
  }

  .file-action:disabled {
    opacity: 0.5;
    cursor: not-allowed;
  }




  .a-route {
    color: var(--primary);
    font-size: var(--font-sm);
  }

  h2 {
    margin: 0;
  }

  dt {
    font-size: var(--font-xs);
    color: var(--muted);
  }

  dd {
    margin: 0;
    font-weight: 500;
  }

  .overdue-text {
    color: var(--danger);
  }

  .form {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
  }

  textarea {
    padding: 9px 12px;
    border: 1px solid var(--field-border);
    border-radius: var(--radius-sm);
    background: var(--surface);
    font-family: inherit;
    font-size: inherit;
    outline: none;
    resize: vertical;
  }

  textarea:focus {
    outline: none;
    border-color: var(--primary-border);
    box-shadow: inset 0 0 0 2px var(--focus-soft);
  }

  .t-head {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: var(--space-2);
    font-size: var(--font-md);
  }

  .t-date {
    color: var(--muted);
    font-size: var(--font-xs);
    margin-left: auto;
  }

  .t-comment {
    color: var(--text);
    font-size: var(--font-md);
    white-space: pre-wrap;
  }

  .event-card-head {
    position: relative;
    align-items: center;
  }

  .event-composer-card .composer > .row :global(button.primary) {
    width: 100%;
  }

  .helper-toggle {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 28px;
    height: 28px;
    margin-left: auto;
    padding: 0;
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    background: var(--surface);
    color: var(--muted);
    cursor: pointer;
  }

  .helper-toggle:hover,
  .helper-toggle[aria-expanded='true'] {
    border-color: var(--primary);
    color: var(--primary);
  }

  .event-helper {
    position: absolute;
    top: calc(100% + 8px);
    right: 0;
    z-index: 20;
    display: flex;
    flex-direction: column;
    gap: 6px;
    width: min(360px, calc(100vw - 48px));
    padding: var(--space-3);
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    background: var(--surface);
    box-shadow: var(--shadow-md);
    color: var(--muted);
    font-size: var(--font-xs);
    line-height: 1.5;
  }

  .event-helper-head {
    display: flex;
    align-items: center;
    gap: 6px;
    color: var(--text);
    font-size: var(--font-sm);
    font-weight: 600;
  }

  .event-helper ul {
    display: flex;
    flex-direction: column;
    gap: 2px;
    margin: 0;
    padding-left: 18px;
  }

  .visibility-row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 4px var(--space-3);
  }

  .visibility-toggle {
    display: flex;
    align-items: flex-start;
    gap: 10px;
    width: 100%;
    padding: 10px 12px;
    border: 1px solid var(--border-secondary);
    border-radius: var(--radius-sm);
    background: var(--bg);
    color: var(--text);
    font-size: var(--font-sm);
    cursor: pointer;
    transition: border-color 0.15s ease, background-color 0.15s ease;
  }

  .visibility-toggle:hover {
    border-color: var(--border);
    background: var(--surface);
  }

  .visibility-toggle:has(input:checked) {
    border-color: var(--primary);
  }

  .visibility-toggle input {
    flex: 0 0 auto;
    width: 16px;
    height: 16px;
    margin-top: 2px;
    accent-color: var(--primary);
    cursor: pointer;
  }

  .visibility-body {
    display: flex;
    flex-direction: column;
    gap: 2px;
    min-width: 0;
  }

  .visibility-title {
    font-weight: 600;
    line-height: 1.3;
  }

  .visibility-hint {
    color: var(--muted);
    font-size: var(--font-xs);
    line-height: 1.35;
  }

  .composer {
    margin-top: var(--space-2);
  }

  .file-internal {
    padding: 1px 6px;
    border-radius: 999px;
    background: var(--bg);
    color: var(--muted);
    font-size: var(--font-xs);
  }

  .file-delete-name {
    color: var(--text);
    overflow-wrap: anywhere;
  }

  .files-upload-card {
    padding: var(--space-3);
    gap: var(--space-2);
  }

  .files-upload-form {
    gap: var(--space-2);
  }

  .files-upload-body {
    display: grid;
    grid-template-columns: minmax(0, 1.15fr) minmax(260px, 0.85fr);
    gap: var(--space-3);
    align-items: stretch;
  }

  .files-upload-left,
  .files-upload-right {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    min-width: 0;
  }

  .files-upload-left .files-dropzone {
    flex: 1;
    min-height: 150px;
  }

  .files-upload-right .files-upload-actions {
    margin-top: auto;
  }

  @media (max-width: 900px) {
    .files-upload-body {
      grid-template-columns: minmax(0, 1fr);
    }

    .files-upload-left .files-dropzone {
      min-height: 0;
    }
  }

  .files-upload-hint {
    margin: 0 0 var(--space-2);
    color: var(--muted);
    font-size: var(--font-xs);
    line-height: 1.4;
  }

  .files-upload-hint .link-btn {
    display: inline;
    font-size: var(--font-xs);
    white-space: normal;
  }

  .event-composer-hint {
    margin: 0 0 var(--space-3);
    color: var(--muted);
    font-size: var(--font-xs);
    line-height: 1.4;
  }

  .files-dropzone {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 4px;
    padding: 20px 12px;
    border: 1px dashed var(--border);
    border-radius: var(--radius-md);
    background: var(--bg);
    color: var(--muted);
    text-align: center;
    cursor: pointer;
    transition: border-color 0.15s ease, color 0.15s ease, background-color 0.15s ease;
  }

  .files-dropzone:hover {
    border-color: var(--primary);
    background: var(--surface);
  }

  .files-dropzone input,
  .files-replace input {
    display: none;
  }

  .files-dropzone-icon {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 40px;
    height: 40px;
    border-radius: 50%;
    background: var(--surface);
    color: var(--primary);
    box-shadow: var(--shadow-sm);
  }

  .files-dropzone-title {
    margin-top: 2px;
    color: var(--text);
    font-size: var(--font-md);
    font-weight: 600;
  }

  .files-dropzone:hover .files-dropzone-title {
    color: var(--primary);
  }

  .files-dropzone-hint {
    max-width: 26ch;
    font-size: var(--font-xs);
    line-height: 1.35;
  }

  .files-selected {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 8px;
    border: 1px solid var(--border-secondary);
    border-radius: var(--radius-sm);
    background: var(--bg);
    color: var(--muted);
  }

  .files-selected-info {
    display: flex;
    flex: 1;
    flex-direction: column;
    gap: 1px;
    min-width: 0;
  }

  .files-selected-name {
    overflow: hidden;
    color: var(--text);
    font-size: var(--font-xs);
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .files-selected-size {
    color: var(--muted);
    font-size: var(--font-xs);
  }

  .files-selected-remove {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    flex: 0 0 auto;
    width: 24px;
    height: 24px;
    padding: 0;
    border: none;
    border-radius: 4px;
    background: transparent;
    color: var(--muted);
    cursor: pointer;
  }

  .files-selected-remove:hover:not(:disabled) {
    background: var(--fill-hover);
    color: var(--text);
  }

  .files-replace {
    display: inline-flex;
    align-self: flex-start;
    padding: 5px 9px;
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    background: var(--surface);
    color: var(--primary);
    font-size: var(--font-xs);
    font-weight: 500;
    cursor: pointer;
  }

  .files-replace:hover {
    border-color: var(--primary);
  }

  .files-upload-form .field {
    font-size: var(--font-xs);
  }

  .files-upload-form .field textarea {
    padding: 7px 10px;
    font-size: var(--font-sm);
  }

  .files-upload-actions {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-2);
    padding-top: var(--space-2);
    border-top: 1px solid var(--border-secondary);
  }

  .files-comment-toggle {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 6px 10px;
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    background: var(--surface);
    color: var(--text);
    font-size: var(--font-sm);
    font-weight: 500;
  }

  .files-comment-toggle:hover {
    border-color: var(--primary);
    color: var(--primary);
    text-decoration: none;
  }

  @media (max-width: 720px) {
    .files-upload-actions {
      flex-direction: column;
      align-items: stretch;
    }

    .files-upload-actions :global(button) {
      width: 100%;
    }

    .notify-close,
    .files-selected-remove,
    .it-del {
      width: 32px;
      height: 32px;
    }
  }

  .event-file-link {
    display: inline-flex;
    align-items: center;
    align-self: flex-start;
    gap: 6px;
    margin-top: var(--space-2);
    font-size: var(--font-sm);
  }

  .discussion {
    display: flex;
    flex-direction: column;
  }

  .events-title {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    min-width: 0;
  }

  .events-count {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-width: 22px;
    height: 20px;
    padding: 0 6px;
    border: 1px solid var(--border-secondary);
    border-radius: 999px;
    background: var(--bg);
    color: var(--muted);
    font-size: var(--font-xs);
    font-weight: 600;
  }

  .history-section {
    margin-top: var(--space-4);
    padding-top: var(--space-3);
    border-top: 1px solid var(--border-secondary);
  }

  .history-section h3 {
    margin: 0 0 var(--space-3);
    font-size: var(--font-md);
    color: var(--muted);
  }





  .discussion-item {
    display: grid;
    grid-template-columns: 26px minmax(0, 1fr);
    gap: var(--space-3);
    padding: var(--space-3) 0;
    border-bottom: 1px solid var(--border-secondary);
  }

  .discussion-item:last-child {
    border-bottom: none;
  }

  .di-icon {
    display: flex;
    align-items: center;
    justify-content: center;
    width: 26px;
    height: 26px;
    margin-top: 1px;
    border-radius: 50%;
    background: var(--primary-bg);
    color: var(--primary);
  }

  .di-icon.activity {
    background: var(--success-bg);
    color: var(--success-text);
  }

  .di-main {
    min-width: 0;
  }

  .di-head {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 4px var(--space-2);
    font-size: var(--font-sm);
  }

  .di-kind {
    color: var(--primary);
    font-size: var(--font-xs);
    font-weight: 600;
  }

  .di-kind.activity {
    color: var(--success-text);
  }

  .di-shared {
    padding: 1px 6px;
    border-radius: 999px;
    background: var(--success-bg);
    color: var(--success-text);
    font-size: var(--font-xs);
    font-weight: 500;
  }

  .di-author {
    font-weight: 500;
  }

  .di-time {
    margin-left: auto;
    color: var(--muted);
    font-size: var(--font-xs);
    white-space: nowrap;
  }

  .di-body {
    margin-top: 4px;
    color: var(--text);
    font-size: var(--font-md);
    line-height: 1.45;
    white-space: pre-wrap;
  }

  .radio-list {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
  }

  .field {
    display: flex;
    flex-direction: column;
    gap: 4px;
    font-size: var(--font-sm);
    color: var(--muted);
  }

  .field input[type='text'] {
    padding: 9px 12px;
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    background: var(--surface);
    font: inherit;
    color: var(--text);
  }

  .field textarea {
    padding: 9px 12px;
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    background: var(--surface);
    font: inherit;
    color: var(--text);
    resize: vertical;
  }

  .field textarea:focus,
  .field input[type='text']:focus {
    border-color: var(--primary-border);
    outline: none;
    box-shadow: inset 0 0 0 2px var(--focus-soft);
  }

  .radio {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    font-size: var(--font-md);
  }

  .muted {
    color: var(--muted);
  }

  .center {
    display: grid;
    place-items: center;
    padding: var(--space-6);
  }

  .lots-loading {
    display: grid;
    place-items: center;
    padding: var(--space-4);
  }

  .lots-card .alert .link-btn {
    flex: 0 0 auto;
    margin-left: auto;
  }

  .lots-levels {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
    gap: var(--space-2);
  }

  .lot-level {
    display: flex;
    flex-direction: column;
    gap: 4px;
    padding: var(--space-2) var(--space-3);
    border: 1px solid var(--border-secondary);
    border-radius: var(--radius-sm);
  }

  .lot-level-title {
    display: flex;
    justify-content: space-between;
    gap: var(--space-2);
    font-size: var(--font-sm);
  }

  .lot-level-nums {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-3);
    color: var(--muted);
    font-size: var(--font-xs);
  }

  .lot-level-nums strong {
    color: var(--text);
  }

  .lots-section {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
  }

  .lots-subtitle {
    margin: 0;
    font-size: var(--font-sm);
    font-weight: 600;
  }

  .lots-group {
    display: flex;
    flex-direction: column;
    gap: 4px;
  }

  .lots-group-head {
    display: flex;
    justify-content: space-between;
    gap: var(--space-2);
    font-size: var(--font-sm);
  }

  .lots-table {
    border: 1px solid var(--border-secondary);
    border-radius: var(--radius-sm);
    overflow: hidden;
  }

  .lot-row {
    display: grid;
    grid-template-columns: minmax(100px, 1.4fr) minmax(90px, 1fr) minmax(80px, 0.7fr);
    gap: var(--space-2);
    padding: 6px 10px;
    border-bottom: 1px solid var(--border-secondary);
    font-size: var(--font-sm);
  }

  .lot-row:last-child {
    border-bottom: none;
  }

  .lot-head {
    background: var(--fill-tertiary);
    color: var(--muted);
    font-size: var(--font-xs);
  }

  .lot-qty {
    text-align: right;
    font-variant-numeric: tabular-nums;
  }

  .lot-code {
    overflow-wrap: anywhere;
  }

  .lot-date {
    color: var(--muted);
  }

  .lot-action {
    text-align: right;
  }

  .issues-table {
    overflow-x: auto;
  }

  .lot-row.issue {
    grid-template-columns: minmax(120px, 1.2fr) minmax(90px, 1fr) repeat(3, minmax(70px, 0.6fr)) minmax(60px, 0.5fr);
    min-width: 560px;
  }

  .lot-limits {
    margin-top: -4px;
  }

  @media (max-width: 400px) {
    .it-row.prices {
      grid-template-areas:
        'name name del'
        'qty qty qty'
        'wh wh wh'
        'price price price'
        'sum sum sum';
    }

    .it-row.prices .it-sum {
      justify-self: end;
    }
  }

  @media (max-width: 480px) {
    .req-id,
    .req-date {
      font-size: var(--font-lg);
    }

    :global(.toolbar-actions .trigger-label) {
      display: none;
    }

    :global(.toolbar-actions .menu-trigger.labelled) {
      min-width: 56px;
      padding: 0 8px;
    }
  }

  @media (pointer: coarse) {
    .status-chip,
    .notify-close,
    .it-del,
    .helper-toggle,
    .items-icon-btn,
    .file-action,
    .step {
      min-width: 44px;
      min-height: 44px;
    }

    .qty-box,
    .qty-input {
      min-height: 44px;
    }
  }
</style>
