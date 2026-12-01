<script lang="ts">
  import { onDestroy, onMount, tick } from 'svelte';
  import { ApiError } from '../lib/api/client';

  function num(raw: string, fallback: number): number {
    const v = Number(String(raw).replace(',', '.').trim());
    return Number.isFinite(v) && v > 0 ? v : fallback;
  }
  import {
    activateStockItem,
    createStockItem,
    deactivateStockItem,
    deleteItemPhoto,
    deleteStockItem,
    getStockLevel,
    invalidateItemPhoto,
    listItemTypes,
    listWarehouses,
    loadItemPhotoUrl,
    searchNomenclature,
    updateStockItem,
    uploadItemPhoto
  } from '../lib/api/stocks';
  import { listItemGroups } from '../lib/api/groups';
  import { listPriceTypes } from '../lib/api/prices';
  import type {
    ItemGroup,
    ItemType,
    NomenclatureItem,
    PriceType,
    StockCompositionItem,
    StockLevel,
    StockLevelEntry,
    StockPhoto,
    StockWarehouse
  } from '../lib/api/types';
  import Button from '../lib/components/ui/Button.svelte';
  import Icon from '../lib/components/ui/Icon.svelte';
  import { tablist } from '../lib/a11y/tablist';
  import { compressImage } from '../lib/images/compress';
  import Input from '../lib/components/ui/Input.svelte';
  import Modal from '../lib/components/ui/Modal.svelte';
  import Select from '../lib/components/ui/Select.svelte';
  import Textarea from '../lib/components/ui/Textarea.svelte';
  import PhotoGallery from '../lib/components/stocks/PhotoGallery.svelte';
  import SearchInput from '../lib/components/ui/SearchInput.svelte';
  import Spinner from '../lib/components/ui/Spinner.svelte';
  import { appSettings } from '../lib/stores/app-settings.svelte';
  import { formatDate, stockQuantityText } from '../lib/format';
  import { router } from '../lib/router.svelte';

  interface Props {
    id: number;
  }

  interface PendingPhoto {
    file: File;
    url: string;
  }

  interface GalleryPhoto {
    key: string;
    url: string | null;
    serverId: number | null;
    pendingIndex: number | null;
  }

  type TabId = 'main' | 'levels' | 'prices' | 'composition';

  let { id }: Props = $props();

  const MAX_PHOTOS = 10;
  const UNITS = [
    'шт',
    'упак',
    'компл',
    'набор',
    'пар',
    'кг',
    'г',
    'т',
    'л',
    'мл',
    'м',
    'см',
    'мм',
    'м²',
    'м³',
    'рул',
    'лист',
    'меш',
    'пач',
    'кор'
  ];
  const isNew = $derived(id <= 0);
  const photoAspect = $derived(appSettings.photoAspect);
  const photoFit = $derived(appSettings.photoFit);

  let loading = $state(true);
  let saving = $state(false);
  let error = $state('');
  let message = $state('');
  let baseline = $state('');
  let nameError = $state('');
  let levelErrors = $state<Record<string, string>>({});
  let priceErrors = $state<Record<string, string>>({});
  let compositionErrors = $state<Record<string, string>>({});

  let name = $state('');
  let unit = $state('шт');
  // Единицы/количество (docs/quantity-units-spec.md); unit (UNIT) = единица хранения.
  let unitSale = $state('');
  let qtyStep = $state('0.001');
  let qtyMin = $state('0.001');
  let saleToStorageFactor = $state('1');
  let priceUnit = $state('');
  let article = $state('');
  let quantity = $state('0');
  let description = $state('');
  let groupId = $state(0);
  let warehousePrices = $state<Record<string, Record<string, string>>>({});

  let warehouses = $state<StockWarehouse[]>([]);
  let warehouseId = $state(0);
  let groups = $state<ItemGroup[]>([]);
  let priceTypes = $state<PriceType[]>([]);

  let tab = $state<TabId>('main');
  let levels = $state<StockLevelEntry[]>([]);
  let levelEdits = $state<Record<string, string>>({});

  let itemType = $state('product');
  let itemTypes = $state<ItemType[]>([]);
  let composition = $state<StockCompositionItem[]>([]);
  let compositionEdits = $state<Record<string, string>>({});

  let pickerOpen = $state(false);
  let pickerQuery = $state('');
  let pickerResults = $state<NomenclatureItem[]>([]);
  let pickerLoading = $state(false);
  let pickerError = $state('');

  const TYPE_TITLES: Record<string, string> = { product: 'Товар', service: 'Услуга', set: 'Набор' };

  const isSet = $derived(itemType === 'set');

  function typeTitleOf(code: string): string {
    return itemTypes.find((type) => type.code === code)?.title ?? TYPE_TITLES[code] ?? code;
  }

  function selectTab(next: TabId): void {
    tab = next;
  }

  async function handleTabKeydown(event: KeyboardEvent, current: TabId): Promise<void> {
    const ids = tabs.map((item) => item.id);
    const index = ids.indexOf(current);

    if (index < 0) {
      return;
    }

    let nextIndex = index;

    switch (event.key) {
      case 'ArrowRight':
        nextIndex = (index + 1) % ids.length;
        break;
      case 'ArrowLeft':
        nextIndex = (index - 1 + ids.length) % ids.length;
        break;
      case 'Home':
        nextIndex = 0;
        break;
      case 'End':
        nextIndex = ids.length - 1;
        break;
      default:
        return;
    }

    const next = ids[nextIndex];

    if (next === undefined) {
      return;
    }

    event.preventDefault();
    tab = next;
    await tick();
    document.getElementById(`item-tab-${next}`)?.focus();
  }

  function buildWarehousePrices(item: StockLevel): Record<string, Record<string, string>> {
    const matrix = item.warehouse_prices ?? {};
    const legacy = item.prices ?? {};
    const result: Record<string, Record<string, string>> = {};

    for (const level of levels) {
      const sid = level.warehouse_sid;
      const source: Record<string, number> = {
        ...(level.current ? legacy : {}),
        ...(matrix[sid] ?? {})
      };
      const row: Record<string, string> = {};

      for (const type of priceTypes) {
        const value = source[String(type.id)];
        row[String(type.id)] = value === undefined || value === null ? '' : String(value);
      }

      result[sid] = row;
    }

    return result;
  }

  function editSnapshot(): string {
    return JSON.stringify({
      name,
      unit,
      article,
      description,
      groupId,
      itemType,
      levels: levels.map((level) => [
        level.warehouse_sid,
        levelEdits[level.warehouse_sid] ?? ''
      ]),
      prices: levels.flatMap((level) =>
        priceTypes.map((type) => [
          level.warehouse_sid,
          type.id,
          warehousePrices[level.warehouse_sid]?.[String(type.id)] ?? ''
        ])
      ),
      composition: composition.map((row) => [
        row.item_sid,
        compositionEdits[row.item_sid] ?? ''
      ]),
      photos: [pendingPhotos.length, [...pendingPhotoDeletes].sort((a, b) => a - b)]
    });
  }

  const priceColumns = $derived(
    priceTypes.filter((type) =>
      levels.some((level) => (level.price_type_ids ?? []).includes(type.id))
    )
  );

  const tabs = $derived.by((): { id: TabId; label: string }[] => {
    const result: { id: TabId; label: string }[] = [{ id: 'main', label: 'Основное' }];

    if (!isNew) {
      result.push({ id: 'levels', label: 'Остатки' });
    }

    if (!isNew && pricesEnabled && priceColumns.length > 0) {
      result.push({ id: 'prices', label: 'Цены' });
    }

    if (isSet) {
      result.push({ id: 'composition', label: 'Состав' });
    }

    return result;
  });

  const currentLevel = $derived(levels.find((level) => level.current) ?? null);
  const dirty = $derived(editSnapshot() !== baseline);
  const totalQuantity = $derived(
    levels.reduce((sum, level) => {
      const value = Number(String(levelEdits[level.warehouse_sid] ?? level.quantity).replace(',', '.'));

      return sum + (Number.isFinite(value) ? value : 0);
    }, 0)
  );

  // Σ по складам + зарезервированное R + физический P = A + R.
  const totalReserved = $derived(levels.reduce((sum, level) => sum + (Number(level.reserved) || 0), 0));
  const totalPhysical = $derived(totalQuantity + totalReserved);

  $effect(() => {
    if (!tabs.some((item) => item.id === tab)) {
      tab = 'main';
    }
  });

  $effect(() => {
    const query = pickerQuery;
    const timer = setTimeout(() => void runPickerSearch(query), 350);

    return () => clearTimeout(timer);
  });

  let canEdit = $state(false);
  let canManagePhotos = $state(false);
  let canDeactivate = $state(false);
  let canDelete = $state(false);
  let deactivateBlocked = $state<string | null>(null);
  let deleteBlocked = $state<string | null>(null);
  let active = $state(true);
  let statusBusy = $state(false);
  let pricesEnabled = $state(false);
  let groupsEnabled = $state(false);

  let photos = $state<StockPhoto[]>([]);
  let pendingPhotos = $state<PendingPhoto[]>([]);
  let pendingPhotoDeletes = $state<number[]>([]);
  let photoUrls = $state<Record<number, string | null>>({});
  let photoBusy = $state(false);
  let photoError = $state('');

  let lightboxOpen = $state(false);
  let photoIndex = $state(0);
  let maxUrls = $state<Record<number, string | null>>({});

  const galleryPhotos = $derived<GalleryPhoto[]>([
    ...photos
      .filter((photo) => !pendingPhotoDeletes.includes(photo.id))
      .map((photo) => ({
        key: `s${photo.id}`,
        url: photoUrls[photo.id] ?? null,
        serverId: photo.id,
        pendingIndex: null
      })),
    ...pendingPhotos.map((photo, index) => ({
      key: `p${index}`,
      url: photo.url,
      serverId: null,
      pendingIndex: index
    }))
  ]);

  const lightboxUrl = $derived.by(() => {
    const photo = galleryPhotos[photoIndex];

    if (photo === undefined) {
      return null;
    }

    if (photo.serverId !== null) {
      return maxUrls[photo.serverId] ?? photoUrls[photo.serverId] ?? null;
    }

    return photo.url;
  });

  $effect(() => {
    if (!lightboxOpen) {
      return;
    }

    for (const photo of photos) {
      if (maxUrls[photo.id] === undefined) {
        void loadItemPhotoUrl(photo.id, 'max').then((url) => {
          maxUrls[photo.id] = url;
        });
      }
    }
  });

  $effect(() => {
    if (photoIndex >= galleryPhotos.length) {
      photoIndex = 0;
    }
  });

  function prevPhoto(): void {
    if (galleryPhotos.length > 1) {
      photoIndex = (photoIndex - 1 + galleryPhotos.length) % galleryPhotos.length;
    }
  }

  function nextPhoto(): void {
    if (galleryPhotos.length > 1) {
      photoIndex = (photoIndex + 1) % galleryPhotos.length;
    }
  }

  function removePendingPhoto(index: number): void {
    const pending = pendingPhotos[index];

    if (pending !== undefined) {
      URL.revokeObjectURL(pending.url);
    }

    pendingPhotos = pendingPhotos.filter((_, position) => position !== index);
  }

  function removeGalleryPhoto(photo: GalleryPhoto): void {
    if (photo.serverId !== null) {
      // Удаление серверного фото тоже вступает в силу только после «Сохранить».
      pendingPhotoDeletes = [...new Set([...pendingPhotoDeletes, photo.serverId])];
      photoError = '';
    } else if (photo.pendingIndex !== null) {
      removePendingPhoto(photo.pendingIndex);
    }
  }

  const deactivateBlockReason = $derived(
    deactivateBlocked === 'in_sets'
      ? 'Номенклатура входит в состав наборов — сначала уберите её из состава.'
      : ''
  );
  const deleteBlockReason = $derived(
    deleteBlocked === 'in_sets'
      ? 'Номенклатура входит в состав наборов — сначала уберите её из состава.'
      : deleteBlocked === 'in_requests'
        ? 'Номенклатура использовалась в заявках — удалить нельзя, доступна деактивация.'
        : ''
  );

  onMount(() => {
    void load();
  });

  onDestroy(() => {
    for (const pending of pendingPhotos) {
      URL.revokeObjectURL(pending.url);
    }
  });

  function goBack(): void {
    router.navigate(isNew ? '/stocks' : `/stocks/items/${id}`);
  }

  async function load(): Promise<void> {
    loading = true;
    error = '';
    nameError = '';
    levelErrors = {};
    priceErrors = {};
    compositionErrors = {};
    let loadedItem: StockLevel | null = null;

    try {
      if (isNew) {
        const data = await listWarehouses();
        warehouses = data.items;
        warehouseId = data.items[0]?.id ?? 0;
        canEdit = data.can_edit;
        canManagePhotos = data.can_edit;
        pricesEnabled = appSettings.pricesEnabled;
        groupsEnabled = appSettings.groupsEnabled;
        itemTypes = (await listItemTypes().catch(() => ({ items: [] }))).items;
      } else {
        const data = await getStockLevel(id);
        const item = data.item;

        name = item.name;
        unit = item.unit;
        unitSale = item.unit_sale ?? item.unit ?? '';
        qtyStep = String(item.qty_step ?? 0.001);
        qtyMin = String(item.qty_min ?? 0.001);
        saleToStorageFactor = String(item.sale_to_storage_factor ?? 1);
        priceUnit = item.price_unit ?? '';
        article = item.article ?? '';
        quantity = String(item.quantity);
        description = item.description ?? '';
        groupId = item.group_id ?? 0;
        warehouseId = item.warehouse_id;
        canEdit = data.can_edit;
        canManagePhotos = data.can_manage_photos;
        canDeactivate = data.can_deactivate;
        canDelete = data.can_delete;
        deactivateBlocked = data.deactivate_blocked;
        deleteBlocked = data.delete_blocked;
        active = item.active ?? true;
        pricesEnabled = data.prices_enabled;
        groupsEnabled = data.groups_enabled;
        itemType = item.type ?? 'product';
        itemTypes = data.item_types ?? [];
        composition = item.composition ?? [];
        compositionEdits = Object.fromEntries(
          composition.map((row) => [row.item_sid, String(row.quantity)])
        );
        photos = item.photos ?? [];
        levels = item.levels ?? [];
        levelEdits = Object.fromEntries(levels.map((level) => [level.warehouse_sid, String(level.quantity)]));
        void loadPhotoUrls();
        loadedItem = item;
      }

      if (pricesEnabled) {
        priceTypes = (await listPriceTypes().catch(() => ({ items: [] }))).items;
      }

      if (groupsEnabled) {
        groups = (await listItemGroups().catch(() => ({ items: [] }))).items;
      }

      if (loadedItem !== null) {
        warehousePrices = buildWarehousePrices(loadedItem);
      }

      baseline = editSnapshot();
    } catch (cause) {
      error = cause instanceof ApiError ? cause.message : 'Не удалось загрузить номенклатуру';
    } finally {
      loading = false;
    }
  }

  async function loadPhotoUrls(): Promise<void> {
    for (const photo of photos) {
      if (photoUrls[photo.id] === undefined) {
        photoUrls[photo.id] = await loadItemPhotoUrl(photo.id, 'preview');
      }
    }
  }

  async function uploadPhotoFile(event: Event): Promise<void> {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0] ?? null;
    input.value = '';

    if (file === null) {
      return;
    }

    photoBusy = true;
    photoError = '';

    try {
      const prepared = await compressImage(file, { maxSize: 1600 });
      const kept = photos.length - pendingPhotoDeletes.length;

      // Фото — часть черновика: на сервер уходят только по кнопке «Сохранить».
      if (kept + pendingPhotos.length >= MAX_PHOTOS) {
        photoError = `Можно добавить не больше ${MAX_PHOTOS} фото`;
        return;
      }

      pendingPhotos = [...pendingPhotos, { file: prepared, url: URL.createObjectURL(prepared) }];
    } catch {
      photoError = 'Не удалось подготовить фото';
    } finally {
      photoBusy = false;
    }
  }

  /** Применяет отложенные изменения фото. Вызывается только при сохранении карточки. */
  async function commitPhotoDraft(itemId: number): Promise<boolean> {
    if (pendingPhotoDeletes.length === 0 && pendingPhotos.length === 0) {
      return true;
    }

    photoBusy = true;
    photoError = '';
    const failedDeletes: number[] = [];
    const failedUploads: PendingPhoto[] = [];

    try {
      for (const photoId of pendingPhotoDeletes) {
        try {
          await deleteItemPhoto(photoId);
          invalidateItemPhoto(photoId);
          delete photoUrls[photoId];
          delete maxUrls[photoId];
        } catch {
          failedDeletes.push(photoId);
        }
      }

      for (const pending of pendingPhotos) {
        try {
          await uploadItemPhoto(itemId, pending.file);
          URL.revokeObjectURL(pending.url);
        } catch {
          failedUploads.push(pending);
        }
      }

      const fresh = await getStockLevel(itemId);
      photos = fresh.item.photos ?? [];
      await loadPhotoUrls();

      pendingPhotoDeletes = failedDeletes;
      pendingPhotos = failedUploads;

      if (failedDeletes.length > 0 || failedUploads.length > 0) {
        photoError = 'Часть фото не удалось сохранить — повторите сохранение';
        return false;
      }

      return true;
    } catch (cause) {
      photoError = cause instanceof ApiError ? cause.message : 'Не удалось сохранить фото';
      return false;
    } finally {
      photoBusy = false;
    }
  }

  function openPicker(): void {
    pickerOpen = true;
    pickerQuery = '';
    pickerResults = [];
    pickerError = '';
  }

  async function runPickerSearch(query: string): Promise<void> {
    const trimmed = query.trim();

    if (!pickerOpen || trimmed === '') {
      pickerResults = [];
      return;
    }

    pickerLoading = true;
    pickerError = '';

    try {
      pickerResults = (await searchNomenclature(trimmed)).items;
    } catch (cause) {
      pickerError = cause instanceof ApiError ? cause.message : 'Не удалось выполнить поиск';
    } finally {
      pickerLoading = false;
    }
  }

  function addComponent(item: NomenclatureItem): void {
    if (composition.some((row) => row.item_sid === item.sid)) {
      return;
    }

    composition = [
      ...composition,
      {
        item_sid: item.sid,
        name: item.name,
        unit: item.unit,
        type: item.type,
        article: item.article,
        quantity: 1
      }
    ];
    compositionEdits = { ...compositionEdits, [item.sid]: '1' };
  }

  function removeComponent(sid: string): void {
    composition = composition.filter((row) => row.item_sid !== sid);
    const next = { ...compositionEdits };
    delete next[sid];
    compositionEdits = next;
  }

  async function toggleActive(): Promise<void> {
    if (isNew || statusBusy) {
      return;
    }

    statusBusy = true;
    error = '';
    message = '';

    try {
      const result = active ? await deactivateStockItem(id) : await activateStockItem(id);
      active = result.active;
      message = active ? 'Номенклатура активирована' : 'Номенклатура деактивирована';
    } catch (cause) {
      error = cause instanceof ApiError ? cause.message : 'Не удалось изменить статус номенклатуры';
    } finally {
      statusBusy = false;
    }
  }

  async function deleteItem(): Promise<void> {
    if (isNew || statusBusy) {
      return;
    }

    if (!confirm(`Удалить номенклатуру «${name || 'без названия'}»? Действие необратимо.`)) {
      return;
    }

    statusBusy = true;
    error = '';
    message = '';

    try {
      await deleteStockItem(id);
      router.navigate('/stocks');
    } catch (cause) {
      error = cause instanceof ApiError ? cause.message : 'Не удалось удалить номенклатуру';
      statusBusy = false;
    }
  }

  async function save(): Promise<void> {
    error = '';
    message = '';
    nameError = '';
    levelErrors = {};
    priceErrors = {};
    compositionErrors = {};

    const trimmedName = name.trim();
    const nextLevelErrors: Record<string, string> = {};
    const nextPriceErrors: Record<string, string> = {};
    const nextCompositionErrors: Record<string, string> = {};

    if (trimmedName === '') {
      nameError = 'Укажите название номенклатуры';
    }

    const rawQuantity = currentLevel !== null ? levelEdits[currentLevel.warehouse_sid] : quantity;
    const qty = Number(String(rawQuantity ?? '').replace(',', '.'));

    if (!Number.isFinite(qty) || qty < 0 || qty > 1000000000) {
      if (currentLevel !== null) {
        nextLevelErrors[currentLevel.warehouse_sid] = 'Некорректный остаток';
      } else {
        error = 'Укажите корректный остаток (не меньше нуля)';
      }
    }

    const pricePayload: Record<string, Record<string, number | null>> = {};

    if (pricesEnabled) {
      for (const level of levels) {
        const row = warehousePrices[level.warehouse_sid] ?? {};
        const usedTypes = level.price_type_ids ?? [];
        const warehouseRow: Record<string, number | null> = {};

        for (const type of priceTypes) {
          if (!usedTypes.includes(type.id)) {
            continue;
          }

          const raw = (row[String(type.id)] ?? '').trim();

          if (raw === '') {
            warehouseRow[String(type.id)] = null;
            continue;
          }

          const value = Number(raw.replace(',', '.'));

          if (!Number.isFinite(value) || value < 0 || value > 1000000000) {
            nextPriceErrors[`${level.warehouse_sid}:${type.id}`] = 'Некорректная цена';
            continue;
          }

          warehouseRow[String(type.id)] = value;
        }

        pricePayload[level.warehouse_sid] = warehouseRow;
      }
    }

    if (isNew && warehouseId <= 0) {
      error = 'Нет доступных складов для создания номенклатуры';
    }

    const levelsPayload: { warehouse_sid: string; quantity: number }[] = [];

    for (const level of levels) {
      if (level.current) {
        continue;
      }

      const value = Number(String(levelEdits[level.warehouse_sid] ?? '').replace(',', '.'));

      if (!Number.isFinite(value) || value < 0) {
        nextLevelErrors[level.warehouse_sid] = 'Некорректный остаток';
        continue;
      }

      levelsPayload.push({ warehouse_sid: level.warehouse_sid, quantity: value });
    }

    const compositionPayload: { item_sid: string; quantity: number }[] = [];

    if (isSet) {
      for (const row of composition) {
        const value = Number(String(compositionEdits[row.item_sid] ?? row.quantity).replace(',', '.'));

        if (!Number.isFinite(value) || value <= 0) {
          nextCompositionErrors[row.item_sid] = 'Некорректное количество';
          continue;
        }

        compositionPayload.push({ item_sid: row.item_sid, quantity: value });
      }
    }

    levelErrors = nextLevelErrors;
    priceErrors = nextPriceErrors;
    compositionErrors = nextCompositionErrors;

    const hasFieldError =
      nameError !== '' ||
      Object.keys(nextLevelErrors).length > 0 ||
      Object.keys(nextPriceErrors).length > 0 ||
      Object.keys(nextCompositionErrors).length > 0;

    if (hasFieldError || error !== '') {
      let focusTarget = '';

      if (nameError !== '') {
        tab = 'main';
        focusTarget = 'item-name';
      } else if (Object.keys(nextLevelErrors).length > 0) {
        tab = 'levels';
        focusTarget = `item-level-${Object.keys(nextLevelErrors)[0]}`;
      } else if (Object.keys(nextPriceErrors).length > 0) {
        tab = 'prices';

        const key = Object.keys(nextPriceErrors)[0];
        const separator = key.lastIndexOf(':');
        focusTarget = `item-price-${key.slice(0, separator)}-${key.slice(separator + 1)}`;
      } else if (Object.keys(nextCompositionErrors).length > 0) {
        tab = 'composition';
        focusTarget = `item-composition-${Object.keys(nextCompositionErrors)[0]}`;
      }

      await tick();

      if (focusTarget) {
        document.getElementById(focusTarget)?.focus();
      }

      return;
    }

    saving = true;

    try {
      const payload = {
        name: trimmedName,
        unit: unit.trim(),
        article: article.trim(),
        type: itemType,
        // Доступный остаток A на текущем складе; P=A+R считает система. P=physical_quantity output не меняется.
        quantity: qty,
        description: description.trim(),
        ...(pricesEnabled && priceColumns.length > 0 ? { warehouse_prices: pricePayload } : {}),
        ...(groupsEnabled ? { group_id: groupId > 0 ? groupId : null } : {}),
        ...(levelsPayload.length > 0 ? { levels: levelsPayload } : {}),
        ...(isSet ? { composition: compositionPayload } : {}),
      // Единицы/количество; unit (UNIT) = единица хранения
      unit_storage: unit.trim(),
        unit_sale: (unitSale.trim() || unit.trim() || ''),
        qty_step: num(qtyStep, 0.001),
        qty_min: num(qtyMin, 0.001),
        sale_to_storage_factor: num(saleToStorageFactor, 1),
        price_unit: priceUnit.trim() === '' ? null : priceUnit.trim()
      };

      if (isNew) {
        const result = await createStockItem(warehouseId, payload);
        const newId = result.item.id;

        await commitPhotoDraft(newId);
        router.navigate(`/stocks/items/${newId}/edit`);
        return;
      }

      const result = await updateStockItem(id, payload);
      name = result.item.name;
      levels = levels.map((level) => ({
        ...level,
        quantity: Number(String(levelEdits[level.warehouse_sid] ?? level.quantity).replace(',', '.'))
      }));

      if (result.item.warehouse_prices) {
        warehousePrices = buildWarehousePrices(result.item);
      }

      const photosSaved = await commitPhotoDraft(id);
      baseline = editSnapshot();
      message = photosSaved ? 'Изменения сохранены' : 'Изменения сохранены, фото — частично';
    } catch (cause) {
      error = cause instanceof ApiError ? cause.message : 'Не удалось сохранить номенклатуру';
    } finally {
      saving = false;
    }
  }
</script>

<section class="page">
  <div class="hero page-hero">
    <div class="head">
      <button
        type="button"
        class="back"
        title="Назад"
        aria-label="Назад"
        onclick={goBack}
      >
        <Icon name="arrow-left" size={16} />
      </button>
      <div class="head-text">
        <h1>
          {isNew ? 'Новая номенклатура' : name || 'Редактирование номенклатуры'}
          {#if !isNew && !active}
            <span class="status off">деактивирована</span>
          {/if}
        </h1>
      </div>

      {#if !isNew && (canDeactivate || canDelete)}
        <div class="head-actions">
          {#if canDeactivate}
            <button
              type="button"
              class="icon-btn"
              title={active ? deactivateBlockReason || 'Деактивировать' : 'Активировать'}
              aria-label={active ? 'Деактивировать' : 'Активировать'}
              disabled={statusBusy || deactivateBlocked !== null}
              onclick={() => void toggleActive()}
            >
              {#if statusBusy}
                <Spinner size={16} />
              {:else}
                <Icon name={active ? 'close-circle' : 'check-circle'} size={16} />
              {/if}
            </button>
          {/if}
          {#if canDelete}
            <button
              type="button"
              class="icon-btn danger"
              title={deleteBlockReason || 'Удалить'}
              aria-label="Удалить"
              disabled={statusBusy || deleteBlocked !== null}
              onclick={() => void deleteItem()}
            >
              {#if statusBusy}
                <Spinner size={16} />
              {:else}
                <Icon name="trash" size={16} />
              {/if}
            </button>
          {/if}
        </div>
      {/if}
    </div>
  </div>

  {#if error}
    <div class="alert" role="alert">
      <span class="alert-icon"><Icon name="close-circle" size={16} /></span>
      <span>{error}</span>
    </div>
  {/if}
  {#if message}
    <div class="notice" role="status">
      <span class="notice-icon"><Icon name="check-circle" size={16} /></span>
      <span>{message}</span>
    </div>
  {/if}

  {#if loading}
    <div class="center"><Spinner size={26} /></div>
  {:else}
    <div class="layout">
      <div class="card">
        <h2>Фото</h2>

        {#if photos.length > 0}
          <div class="viewer">
            <PhotoGallery
              photos={photos}
              variant="tile"
              bind:index={photoIndex}
              onopen={() => (lightboxOpen = true)}
            />
          </div>
        {/if}

        <div class="photo-grid" style="--photo-ratio: {photoAspect}; --photo-fit: {photoFit};">
          {#each galleryPhotos as photo, index (photo.key)}
            <div class="photo-item">
              <button
                type="button"
                class="photo-thumb"
                aria-label={`Открыть фото ${index + 1}`}
                onclick={() => {
                  photoIndex = index;
                  lightboxOpen = true;
                }}
              >
                {#if photo.url}
                  <img src={photo.url} alt="" />
                {/if}
              </button>
              {#if canManagePhotos}
                <button
                  type="button"
                  class="photo-remove"
                  title="Удалить фото"
                  aria-label="Удалить фото"
                  disabled={photoBusy}
                  onclick={() => removeGalleryPhoto(photo)}
                >
                  ×
                </button>
              {/if}
            </div>
          {/each}

          {#if canManagePhotos && galleryPhotos.length < MAX_PHOTOS}
            <label class="photo-add" class:busy={photoBusy}>
              <input
                type="file"
                accept="image/jpeg,image/png,image/webp"
                aria-label="Добавить фото"
                disabled={photoBusy}
                onchange={uploadPhotoFile}
              />
              <Icon name="camera" size={20} />
              <span>Добавить</span>
            </label>
          {/if}
        </div>

        {#if isNew}
          <p class="hint">Фото можно добавить сейчас — они загрузятся после создания номенклатуры.</p>
        {:else}
          <p class="hint">
            До {MAX_PHOTOS} фото. Форматы: jpg, png, webp. Размер до 5 МБ.
            Новые и удалённые фото применяются кнопкой «Сохранить».
          </p>
        {/if}

        {#if photoError}
          <div class="alert" role="alert">
            <span class="alert-icon"><Icon name="close-circle" size={16} /></span>
            <span>{photoError}</span>
          </div>
        {/if}
      </div>

      <form
        class="card"
        novalidate
        onsubmit={(event) => {
          event.preventDefault();

          if (canEdit && !saving && dirty) {
            void save();
          }
        }}
      >
        {#if isNew}
          <p class="hint">
            Номенклатура создаётся деактивированной. Остатки и цены задаются после сохранения.
          </p>
        {/if}

        <div class="header">
          <div class="header-main">
            <h1>{isNew ? 'Новая номенклатура' : name || 'Редактирование'}</h1>
          </div>
          <div class="header-actions">
            <div class="header-tabs">
              <button class="tab {tab === 'main' ? 'active' : ''}" onclick={() => selectTab('main')} aria-label="Основная">
                Основная
              </button>
              <button class="tab {tab === 'levels' ? 'active' : ''}" onclick={() => selectTab('levels')} aria-label="Склады">
                Склады
              </button>
              <button class="tab {tab === 'prices' ? 'active' : ''}" onclick={() => selectTab('prices')} aria-label="Цены">
                Цены
              </button>
            </div>
            <div class="header-dropdown">
              <button class="dropdown-trigger" onclick={() => selectTab('composition')} aria-label="Комплекты">
                Комплекты
              </button>
            </div>
          </div>
        </div>

        {#if tab === 'main'}
        <div class="form" role="tabpanel" id="item-panel-main" aria-labelledby="item-tab-main">
          {#if itemTypes.length > 0}
            <Select label="Тип номенклатуры" bind:value={itemType} disabled={!canEdit}>
              {#if itemType && !itemTypes.some((type) => type.code === itemType)}
                <option value={itemType}>{typeTitleOf(itemType)}</option>
              {/if}
              {#each itemTypes as type (type.code)}
                <option value={type.code}>{type.title}</option>
              {/each}
            </Select>
          {/if}

          <div class="field-block">
            <Input
              label="Название"
              bind:value={name}
              placeholder="Например: Смартфон Pixel 9"
              maxlength={255}
              disabled={!canEdit}
              id="item-name"
              ariaInvalid={Boolean(nameError)}
              ariaDescribedby={nameError ? 'item-name-error' : undefined}
            />
            {#if nameError}<span class="field-error" id="item-name-error">{nameError}</span>{/if}
          </div>

          <div class="row">
            <Input label="Артикул" bind:value={article} placeholder="Код / SKU" maxlength={128} disabled={!canEdit} />
          </div>

          <!-- Единицы и количество (docs/quantity-units-spec.md) -->
          <fieldset class="qty-settings" aria-describedby="qty-settings-hint">
            <legend class="qty-settings-legend">Единицы и количество</legend>

            <div class="qty-grid">
              <Select label="Единица хранения" bind:value={unit} disabled={!canEdit}>
                {#if unit && !UNITS.includes(unit)}
                  <option value={unit}>{unit}</option>
                {/if}
                {#each UNITS as option (option)}
                  <option value={option}>{option}</option>
                {/each}
              </Select>
              <Input label="Единица продажи" bind:value={unitSale} placeholder={unit || 'как хранение'} maxlength={50} disabled={!canEdit} />
            </div>

            <div class="qty-grid">
              <Input label="Шаг количества" type="number" min="0.001" step="0.001" inputmode="decimal" bind:value={qtyStep} disabled={!canEdit} />
              <Input label="Минимум заказа" type="number" min="0.001" step="0.001" inputmode="decimal" bind:value={qtyMin} disabled={!canEdit} />
            </div>

            <div class="qty-grid">
              <Input label="1 единица продажи = … единиц хранения" type="number" min="0.000001" step="0.000001" inputmode="decimal" bind:value={saleToStorageFactor} disabled={!canEdit} />
              <Input label="База цены" bind:value={priceUnit} placeholder={unitSale || unit || 'как единица продажи'} maxlength={50} disabled={!canEdit} />
            </div>

            <p class="qty-settings-hint" id="qty-settings-hint">
              Хранение и продажа могут отличаться. Пример: хранение в литрах, продажа по 1 мл, шаг 1, минимум 1.
              Шаг и минимум — в единице продажи; количество хранится с точностью до 5 знаков.
            </p>
          </fieldset>

          {#if groupsEnabled && groups.length > 0}
            <Select label="Группа" bind:value={groupId} disabled={!canEdit}>
              <option value={0}>Без группы</option>
              {#each groups as group (group.id)}
                <option value={group.id}>{group.title}</option>
              {/each}
            </Select>
          {/if}

          <Textarea
            label="Описание"
            bind:value={description}
            rows={3}
            maxlength={500}
            disabled={!canEdit}
            placeholder="Характеристики, цвет, память — покажется в подсказке при наведении"
          />

        </div>
        {:else if tab === 'levels'}
          <div class="levels" role="tabpanel" id="item-panel-levels" aria-labelledby="item-tab-levels">
            <div class="levels-total">
              <span class="label">Общий остаток</span>
              <span class="total-value">{stockQuantityText(totalQuantity, unit)}</span>
            </div>

            <p class="hint">
              Σ доступный <strong>A</strong> по складам: <strong>{stockQuantityText(totalQuantity, unit)}</strong>;
              Σ зарезервированное <strong>R</strong>: <strong>{stockQuantityText(totalReserved, unit)}</strong>;
              Σ физический <strong>P = A + R</strong>: <strong>{stockQuantityText(totalPhysical, unit)}</strong>.
            </p>

            <p class="hint">Номенклатура одна для всех складов — меняется только количество. Редактируется только доступный остаток <strong>A</strong>.</p>

            {#each levels as level (level.warehouse_sid)}
              <div class="level-row" class:current={level.current}>
                <span class="level-name">
                  {level.warehouse_name}
                  {#if level.current}<span class="tag">текущий</span>{/if}
                </span>
                <div class="level-qty">
                  <Input
                    type="number"
                    bind:value={levelEdits[level.warehouse_sid]}
                    min={0}
                    step="any"
                    ariaLabel={`Остаток для склада «${level.warehouse_name}»`}
                    ariaInvalid={Boolean(levelErrors[level.warehouse_sid])}
                    ariaDescribedby={levelErrors[level.warehouse_sid] ? `item-level-error-${level.warehouse_sid}` : undefined}
                    id={`item-level-${level.warehouse_sid}`}
                    disabled={!canEdit}
                  />
                  {#if levelErrors[level.warehouse_sid]}
                    <span class="field-error" id={`item-level-error-${level.warehouse_sid}`}>{levelErrors[level.warehouse_sid]}</span>
                  {/if}
                </div>
                {#if level.unit}<span class="level-unit">{level.unit}</span>{/if}
                <span class="level-date">{level.actual_date ? formatDate(level.actual_date) : '—'}</span>
              </div>
            {/each}
          </div>
        {:else if tab === 'prices'}
          <div class="price-table" role="tabpanel" id="item-panel-prices" aria-labelledby="item-tab-prices">
            <p class="hint">
              Цены по складам. Для склада доступны только отмеченные в его настройках типы цен;
              для остальных — прочерк.
            </p>

            <div class="pt-scroll">
              <table>
                <thead>
                  <tr>
                    <th class="pt-wh">Склад</th>
                    {#each priceColumns as type (type.id)}
                      <th>{type.title}</th>
                    {/each}
                  </tr>
                </thead>
                <tbody>
                  {#each levels as level (level.warehouse_sid)}
                    <tr class:current={level.current}>
                      <td class="pt-wh">
                        <span class="pt-wh-name">{level.warehouse_name}</span>
                        {#if level.current}<span class="tag">текущий</span>{/if}
                      </td>
                      {#each priceColumns as type (type.id)}
                        <td>
                          {#if (level.price_type_ids ?? []).includes(type.id)}
                            {@const priceKey = `${level.warehouse_sid}:${type.id}`}
                            <input
                              type="text"
                              inputmode="decimal"
                              placeholder="0,00"
                              id={`item-price-${level.warehouse_sid}-${type.id}`}
                              aria-label={`Цена «${type.title}» для склада «${level.warehouse_name}»`}
                              aria-invalid={Boolean(priceErrors[priceKey])}
                              aria-describedby={priceErrors[priceKey] ? `item-price-error-${level.warehouse_sid}-${type.id}` : undefined}
                              disabled={!canEdit}
                              bind:value={warehousePrices[level.warehouse_sid][String(type.id)]}
                            />
                            {#if priceErrors[priceKey]}
                              <span class="price-error" id={`item-price-error-${level.warehouse_sid}-${type.id}`}>{priceErrors[priceKey]}</span>
                            {/if}
                          {:else}
                            <span class="pt-dash">—</span>
                          {/if}
                        </td>
                      {/each}
                    </tr>
                  {/each}
                </tbody>
              </table>
            </div>
          </div>
        {:else}
          <div class="levels" role="tabpanel" id="item-panel-composition" aria-labelledby="item-tab-composition">
            {#if composition.length === 0}
              <div class="empty">Состав пуст — добавьте номенклатуру</div>
            {:else}
              {#each composition as row (row.item_sid)}
                <div class="level-row">
                  <span class="level-name">
                    {row.name}
                    <span class="tag">{typeTitleOf(row.type)}</span>
                  </span>
                  <div class="level-qty">
                    <Input
                      type="number"
                      bind:value={compositionEdits[row.item_sid]}
                      min={0}
                      step="any"
                      ariaLabel={`Количество в составе «${row.name}»`}
                      ariaInvalid={Boolean(compositionErrors[row.item_sid])}
                      ariaDescribedby={compositionErrors[row.item_sid] ? `item-composition-error-${row.item_sid}` : undefined}
                      id={`item-composition-${row.item_sid}`}
                      disabled={!canEdit}
                    />
                    {#if compositionErrors[row.item_sid]}
                      <span class="field-error" id={`item-composition-error-${row.item_sid}`}>{compositionErrors[row.item_sid]}</span>
                    {/if}
                  </div>
                  {#if row.unit}<span class="level-unit">{row.unit}</span>{/if}
                  {#if canEdit}
                    <button
                      type="button"
                      class="row-remove"
                      title="Убрать из состава"
                      aria-label="Убрать из состава"
                      onclick={() => removeComponent(row.item_sid)}
                    >
                      <Icon name="close" size={14} />
                    </button>
                  {/if}
                </div>
              {/each}
            {/if}

            {#if canEdit}
              <div class="comp-add">
                <Button variant="ghost" onclick={openPicker}>Добавить номенклатуру</Button>
              </div>
            {/if}
          </div>
        {/if}

        <div class="actions">
          <Button variant="ghost" disabled={!dirty || saving} onclick={goBack}>Отмена</Button>
          {#if canEdit}
            <Button type="submit" loading={saving} disabled={!dirty}>
              {isNew ? 'Создать номенклатуру' : 'Сохранить'}
            </Button>
          {/if}
        </div>
      </form>
    </div>
  {/if}
</section>

<Modal
  open={lightboxOpen}
  label="Фото"
  wide
  closeButton={false}
  onclose={() => (lightboxOpen = false)}
>
  <div class="lightbox">
    {#if lightboxUrl}
      <img src={lightboxUrl} alt="" />
    {:else}
      <div class="lb-placeholder"><Icon name="picture" size={40} /></div>
    {/if}

    {#if galleryPhotos.length > 1}
      <button type="button" class="lb-nav prev" aria-label="Предыдущее фото" onclick={prevPhoto}>
        <Icon name="arrow-left" size={18} />
      </button>
      <button type="button" class="lb-nav next" aria-label="Следующее фото" onclick={nextPhoto}>
        <Icon name="arrow-right" size={18} />
      </button>
      <span class="lb-counter">{photoIndex + 1}/{galleryPhotos.length}</span>
    {/if}
  </div>
</Modal>

<Modal open={pickerOpen} title="Добавить номенклатуру в состав" wide onclose={() => (pickerOpen = false)}>
  <div class="cand-toolbar">
    <form
      class="cand-search"
      onsubmit={(event) => {
        event.preventDefault();
      }}
    >
      <SearchInput bind:value={pickerQuery} placeholder="Поиск по названию или артикулу" />
    </form>
  </div>

  {#if pickerError}
    <div class="alert" role="alert">
      <span class="alert-icon"><Icon name="close-circle" size={16} /></span>
      <span>{pickerError}</span>
    </div>
  {/if}

  {#if pickerLoading}
    <div class="center"><Spinner size={26} /></div>
  {:else if pickerQuery.trim() === ''}
    <div class="empty">Введите название или артикул</div>
  {:else if pickerResults.length === 0}
    <div class="empty">Ничего не найдено</div>
  {:else}
    <div class="cand-table">
      <div class="cand-head">
        <span>Название</span>
        <span>Артикул</span>
        <span>Тип</span>
        <span>Выбор</span>
      </div>

      {#each pickerResults as item (item.sid)}
        <div class="cand-row">
          <span class="cand-name">{item.name}</span>
          <span class="cand-article">{item.article || '—'}</span>
          <span class="cand-role">{typeTitleOf(item.type)}</span>
          {#if composition.some((row) => row.item_sid === item.sid)}
            <span class="tag on">в составе</span>
          {:else}
            <button type="button" class="cand-add" onclick={() => addComponent(item)}>Добавить</button>
          {/if}
        </div>
      {/each}
    </div>
  {/if}

  <div class="modal-actions">
    <span class="cand-total">Найдено: {pickerResults.length}</span>
    <Button variant="ghost" onclick={() => (pickerOpen = false)}>Закрыть</Button>
  </div>
</Modal>

<style>
  .page {
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
  }

  .hero {
    padding: var(--space-4);
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
    background: var(--surface);
    box-shadow: var(--shadow-sm);
  }

  .head {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--space-3);
  }

  .icon-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 32px;
    height: 32px;
    padding: 0;
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    background: var(--surface);
    color: var(--text-description);
    cursor: pointer;
    transition: color 0.12s ease, border-color 0.12s ease;
  }

  .icon-btn:hover:not(:disabled) {
    border-color: var(--primary-hover);
    color: var(--primary-hover);
  }

  .icon-btn.danger:hover:not(:disabled) {
    border-color: var(--error-border);
    color: var(--danger);
  }

  .icon-btn:disabled {
    opacity: 0.55;
    cursor: not-allowed;
  }

  .back {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 32px;
    height: 32px;
    padding: 0;
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    background: var(--surface);
    color: var(--text);
    cursor: pointer;
    flex: 0 0 auto;
  }

  .back:hover {
    border-color: var(--primary-hover);
    color: var(--primary-hover);
  }

  .head-text {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
    min-width: 0;
  }

  .head-actions {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    flex: 0 0 auto;
    margin-left: auto;
  }

  @media (max-width: 720px) {
    .head-actions {
      width: 100%;
      margin-left: 0;
      padding-left: calc(32px + var(--space-3));
    }
  }

  .status {
    display: inline-block;
    vertical-align: middle;
    margin-left: var(--space-2);
    padding: 0 7px;
    border-radius: 4px;
    font-size: 12px;
    font-weight: 500;
    line-height: 20px;
  }

  .status.off {
    border: 1px solid var(--danger);
    background: var(--danger-bg);
    color: var(--danger);
  }

  h1 {
    margin: 0;
    font-size: var(--font-xl);
    font-weight: 600;
    line-height: 1.4;
    color: var(--text);
    overflow-wrap: anywhere;
  }

  .layout {
    display: grid;
    grid-template-columns: minmax(0, 320px) minmax(0, 1fr);
    gap: var(--space-4);
    align-items: start;
  }

  @media (max-width: 860px) {
    .layout {
      grid-template-columns: minmax(0, 1fr);
    }
  }

  .card {
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
    padding: var(--space-4);
    border: 1px solid var(--border-secondary);
    border-radius: var(--radius-md);
    background: var(--surface);
  }

  h2 {
    margin: 0;
    font-size: 16px;
    font-weight: 600;
    color: var(--text);
  }

  .viewer {
    border: 1px solid var(--border-secondary);
    border-radius: var(--radius-sm);
    overflow: hidden;
  }

  .photo-grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(72px, 1fr));
    gap: var(--space-2);
  }

  .photo-item {
    position: relative;
    aspect-ratio: var(--photo-ratio, 1 / 1);
    border: 1px solid var(--border-secondary);
    border-radius: var(--radius-sm);
    overflow: hidden;
    background: var(--fill-tertiary);
  }

  .photo-thumb {
    display: block;
    width: 100%;
    height: 100%;
    padding: 0;
    border: none;
    background: none;
    cursor: zoom-in;
  }

  .photo-item img {
    display: block;
    width: 100%;
    height: 100%;
    object-fit: var(--photo-fit, contain);
  }

  .photo-remove {
    position: absolute;
    top: 2px;
    right: 2px;
    width: 24px;
    height: 24px;
    padding: 0;
    border: none;
    border-radius: 50%;
    background: rgba(0, 0, 0, 0.55);
    color: #fff;
    font-size: 14px;
    line-height: 1;
    cursor: pointer;
  }

  .photo-remove:disabled {
    opacity: 0.5;
    cursor: default;
  }

  .photo-add {
    position: relative;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 4px;
    aspect-ratio: var(--photo-ratio, 1 / 1);
    border: 1px dashed var(--border);
    border-radius: var(--radius-sm);
    color: var(--muted);
    font-size: 12px;
    cursor: pointer;
  }

  .photo-add:hover {
    border-color: var(--primary);
    color: var(--primary);
  }

  .photo-add:focus-within {
    border-color: var(--primary);
    box-shadow: 0 0 0 2px var(--focus-ring);
    color: var(--primary);
  }

  .photo-add.busy {
    opacity: 0.6;
    pointer-events: none;
  }

  .photo-add input {
    position: absolute;
    width: 1px;
    height: 1px;
    padding: 0;
    margin: -1px;
    overflow: hidden;
    clip: rect(0, 0, 0, 0);
    white-space: nowrap;
    border: 0;
  }

  .form {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
  }

  .row {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(140px, 1fr));
    gap: var(--space-3);
  }

  /* Единицы и количество */
  .qty-settings {
    border: 1px solid var(--border-secondary);
    border-radius: var(--radius-md);
    padding: var(--space-4);
    background: var(--fill-tertiary);
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
    margin: 0;
  }

  .qty-settings-legend {
    padding: 0 var(--space-2);
    font-size: var(--font-md);
    font-weight: 600;
    color: var(--text);
    line-height: 1.2;
  }

  .qty-grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(200px, 1fr));
    gap: var(--space-3);
    align-items: start;
  }

  .qty-settings-hint {
    margin: 0;
    color: var(--muted);
    font-size: var(--font-sm);
    line-height: 1.45;
  }

  .field-block {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
  }

  .field-error {
    color: var(--danger);
    font-size: 12px;
    line-height: 1.4;
  }

  .label {
    font-size: 14px;
    color: var(--text-description);
  }

  .price-table {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
  }

  .pt-scroll {
    overflow: visible;
    border: 1px solid var(--border-secondary);
    border-radius: var(--radius-sm);
  }

  .price-table table {
    width: 100%;
    border-collapse: separate;
    border-spacing: 0;
    min-width: 420px;
  }

  .price-table th,
  .price-table td {
    padding: 8px 12px;
    border-bottom: 1px solid var(--border-secondary);
    text-align: left;
    font-size: 14px;
    white-space: nowrap;
  }

  .price-table thead th {
    position: sticky;
    top: 0;
    z-index: 2;
    background: color-mix(in srgb, var(--text) 4%, var(--surface));
    font-weight: 600;
    color: var(--text);
  }

  .price-table tbody tr:last-child td {
    border-bottom: none;
  }

  .price-table tbody tr.current {
    background: var(--focus-ring);
  }

  .pt-wh {
    position: sticky;
    left: 0;
    z-index: 1;
    border-right: 1px solid var(--border-secondary);
    background: var(--surface);
    font-weight: 500;
    color: var(--text);
  }

  .price-table thead th.pt-wh {
    z-index: 3;
    background: color-mix(in srgb, var(--text) 4%, var(--surface));
  }

  .price-table tbody tr.current .pt-wh {
    background: color-mix(in srgb, var(--primary) 8%, var(--surface));
  }

  .pt-wh-name {
    margin-right: var(--space-2);
  }

  .price-table td input {
    width: 100%;
    min-width: 90px;
    height: 32px;
    padding: 0 11px;
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    background: var(--surface);
    font: inherit;
    font-size: 14px;
    color: var(--text);
    outline: none;
  }

  .price-table td input:focus {
    border-color: var(--primary);
    box-shadow: 0 0 0 2px var(--focus-ring);
  }

  .price-table td input:disabled {
    background: var(--fill-tertiary);
    color: var(--text-description);
  }

  .price-error {
    display: block;
    margin-top: 2px;
    color: var(--danger);
    font-size: 12px;
    line-height: 1.4;
    white-space: normal;
  }

  .pt-dash {
    color: var(--text-description);
  }

  .levels {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
  }

  .levels-total {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: var(--space-3);
    padding: 10px 12px;
    border: 1px solid var(--border-secondary);
    border-radius: var(--radius-sm);
    background: var(--fill-tertiary);
  }

  .total-value {
    font-size: 16px;
    font-weight: 600;
    color: var(--text);
  }

  .level-row {
    display: flex;
    align-items: center;
    gap: var(--space-3);
    padding: 8px 12px;
    border: 1px solid var(--border-secondary);
    border-radius: var(--radius-sm);
  }

  .level-row.current {
    border-color: var(--primary);
    background: var(--focus-ring);
  }

  @media (max-width: 720px) {
    .level-row {
      flex-wrap: wrap;
    }

    .level-name {
      flex-basis: 100%;
    }

    .level-date {
      margin-left: auto;
    }
  }

  .level-name {
    display: inline-flex;
    align-items: center;
    gap: var(--space-2);
    flex: 1 1 auto;
    min-width: 0;
    font-size: 14px;
    color: var(--text);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .level-qty {
    display: flex;
    flex: 0 0 140px;
    flex-direction: column;
    gap: var(--space-1);
  }

  .level-unit {
    flex: 0 0 auto;
    font-size: 13px;
    color: var(--text-description);
  }

  .level-date {
    flex: 0 0 92px;
    text-align: right;
    font-size: 13px;
    color: var(--text-description);
  }

  .comp-add {
    display: flex;
    justify-content: flex-start;
  }

  .tag {
    padding: 0 7px;
    border: 1px solid var(--border);
    border-radius: 4px;
    background: var(--surface);
    font-size: 12px;
    line-height: 20px;
    color: var(--text-description);
  }

  .row-remove {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    flex: 0 0 auto;
    width: 24px;
    height: 24px;
    padding: 0;
    border: none;
    border-radius: var(--radius-sm);
    background: none;
    color: var(--text-description);
    cursor: pointer;
  }

  .row-remove:hover {
    color: var(--danger);
  }

  .empty {
    padding: var(--space-5);
    text-align: center;
    font-size: 14px;
    color: var(--text-description);
  }

  .cand-toolbar {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-3);
    align-items: center;
    justify-content: space-between;
    margin-bottom: var(--space-3);
  }

  .cand-search {
    flex: 1 1 220px;
    max-width: 320px;
    min-width: 0;
  }

  .cand-table {
    display: flex;
    flex-direction: column;
    border: 1px solid var(--border-secondary);
    border-radius: var(--radius-md);
    overflow: hidden;
  }

  .cand-head,
  .cand-row {
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(0, 0.7fr) 130px 110px;
    align-items: center;
    gap: var(--space-3);
    padding: 8px var(--space-3);
  }

  .cand-head {
    background: var(--fill-tertiary);
    font-size: 14px;
    font-weight: 600;
    color: var(--text);
  }

  .cand-row {
    border-top: 1px solid var(--border-secondary);
    font-size: 14px;
  }

  .cand-row:hover {
    background: var(--fill-tertiary);
  }

  .cand-name {
    font-weight: 600;
    color: var(--text);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .cand-article,
  .cand-role {
    color: var(--text-description);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .cand-row .tag {
    justify-self: stretch;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    height: 24px;
    padding: 0 7px;
    border-radius: var(--radius-sm);
    font-size: 14px;
  }

  .cand-add {
    padding: 0 7px;
    height: 24px;
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    background: var(--surface);
    color: var(--primary);
    font: inherit;
    font-size: 14px;
    cursor: pointer;
    transition: color 0.2s ease, border-color 0.2s ease;
  }

  .cand-add:hover:not(:disabled) {
    border-color: var(--primary-hover);
    color: var(--primary-hover);
  }

  .cand-total {
    margin-right: auto;
    font-size: 13px;
    color: var(--text-description);
  }

  .modal-actions {
    display: flex;
    align-items: center;
    justify-content: flex-end;
    gap: var(--space-2);
    margin-top: var(--space-4);
  }

  .actions {
    display: flex;
    justify-content: flex-end;
    gap: var(--space-2);
    padding-top: var(--space-3);
    border-top: 1px solid var(--border-secondary);
  }

  .hint {
    margin: 0;
    font-size: 13px;
    color: var(--text-description);
  }

  .center {
    display: grid;
    place-items: center;
    padding: var(--space-6);
  }

  .alert,
  .notice {
    display: flex;
    align-items: flex-start;
    gap: var(--space-2);
    padding: 8px 12px;
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
    color: var(--text);
    font-size: 14px;
  }

  .alert {
    border-color: var(--error-border);
    background: var(--danger-bg);
  }

  .notice {
    border-color: var(--success-border);
    background: var(--success-bg);
  }

  .alert-icon {
    display: inline-flex;
    flex: 0 0 auto;
    margin-top: 2px;
    color: var(--danger);
  }

  .notice-icon {
    display: inline-flex;
    flex: 0 0 auto;
    margin-top: 2px;
    color: var(--success);
  }

  .lightbox {
    position: relative;
    display: flex;
    align-items: center;
    justify-content: center;
    min-height: 200px;
  }

  .lightbox img {
    display: block;
    max-width: 100%;
    max-height: 70vh;
    object-fit: contain;
  }

  .lb-placeholder {
    display: flex;
    align-items: center;
    justify-content: center;
    width: 100%;
    height: 320px;
    color: var(--text-description);
  }

  .lb-nav {
    position: absolute;
    top: 50%;
    transform: translateY(-50%);
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 44px;
    height: 44px;
    padding: 0;
    border: 1px solid rgba(255, 255, 255, 0.35);
    border-radius: 50%;
    background: rgba(0, 0, 0, 0.5);
    color: #fff;
    cursor: pointer;
    box-shadow: 0 2px 10px rgba(0, 0, 0, 0.3);
    transition: background-color 0.15s ease;
  }

  .lb-nav:hover {
    background: rgba(0, 0, 0, 0.72);
  }

  .lb-nav.prev {
    left: 12px;
  }

  .lb-nav.next {
    right: 12px;
  }

  .lb-counter {
    position: absolute;
    right: 12px;
    bottom: 10px;
    padding: 2px 8px;
    border-radius: 999px;
    background: rgba(0, 0, 0, 0.55);
    color: #fff;
    font-size: 12px;
  .header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-4);
    padding: var(--space-3) 0;
    border-bottom: 1px solid var(--border-secondary);
    margin-bottom: var(--space-4);
  }

  .header-main h1 {
    margin: 0;
    font-size: var(--font-xl);
    font-weight: 600;
    color: var(--text);
  }

  .header-actions {
    display: flex;
    align-items: center;
    gap: var(--space-3);
  }

  .header-tabs {
    display: flex;
    gap: var(--space-1);
    background: var(--fill-tertiary);
    padding: var(--space-1);
    border-radius: var(--radius-md);
  }

  .tab {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    padding: var(--space-2) var(--space-3);
    border: none;
    border-radius: var(--radius-sm);
    background: transparent;
    color: var(--text-description);
    font-size: var(--font-sm);
    font-weight: 500;
    cursor: pointer;
    transition: all 0.15s ease;
  }

  .tab:hover {
    background: var(--fill-hover);
    color: var(--text);
  }

  .tab.active {
    background: var(--surface);
    color: var(--text);
    box-shadow: var(--shadow-sm);
  }

  .header-dropdown {
    margin-left: var(--space-2);
  }

  .dropdown-trigger {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: var(--space-1);
    padding: var(--space-2) var(--space-3);
    border: 1px solid var(--border-secondary);
    border-radius: var(--radius-sm);
    background: var(--surface);
    color: var(--text-description);
    font-size: var(--font-sm);
    font-weight: 500;
    cursor: pointer;
    transition: all 0.15s ease;
  }

  .dropdown-trigger:hover {
    border-color: var(--primary-border);
    color: var(--primary);
  }

  .form {
    animation: fadeIn 0.15s ease;
  }
}
</style>
