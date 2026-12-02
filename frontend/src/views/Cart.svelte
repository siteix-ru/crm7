<script lang="ts">
  import { tick, untrack } from 'svelte';
  import { ApiError } from '../lib/api/client';
  import { previewRequestPrices, type CreateRequestItem } from '../lib/api/requests';
  import { Sequence } from '../lib/async-sequence';
  import { buildPriceUpdates, cartItemKey } from '../lib/cart-prices';
  import { cartItemToRequestItem } from '../lib/cart-request';
  import { appSettings } from '../lib/stores/app-settings.svelte';
  import { cart } from '../lib/stores/cart.svelte';
  import { router } from '../lib/router.svelte';
  import { formatPrice } from '../lib/format';
  import { conversionFactor, qtyMin, qtyStep, quantityForPrice, roundToStep, toStorage, unitSale } from '../lib/qty';
  import Button from '../lib/components/ui/Button.svelte';
  import Modal from '../lib/components/ui/Modal.svelte';
  import PageToolbar from '../lib/components/layout/PageToolbar.svelte';
  import Icon from '../lib/components/ui/Icon.svelte';

  let priceType = $state<{ id: number; title: string } | null>(null);
  let refreshing = $state(false);
  let error = $state('');
  let cartAnnouncement = $state('');
  let confirmClear = $state(false);
  /** Позиция для удаления: `{ index, fromZero }` — `fromZero` — запрос был из ввода нуля. */
  let removeState = $state<{ index: number; fromZero: boolean } | null>(null);

  const pricesEnabled = $derived(appSettings.pricesEnabled);
  const priceSequence = new Sequence();

  // Состав корзины, влияющий на цены. Цены не входят в подпись — иначе
  // применение ответа запускало бы новый запрос.
  const cartSignature = $derived(
    cart.items.map((item) => `${cartItemKey(item)}:${item.quantity}`).join('|')
  );

  function payload(): CreateRequestItem[] {
    return cart.items.map(cartItemToRequestItem);
  }

  async function refreshPrices(): Promise<void> {
    const token = priceSequence.next();

    if (!pricesEnabled || cart.items.length === 0) {
      error = '';
      priceType = null;
      refreshing = false;

      return;
    }

    // Ключи фиксируются до запроса: ответ сопоставляется с отправленным
    // снимком, а не с текущим (возможно, уже изменённым) составом корзины.
    const keys = cart.items.map(cartItemKey);
    const snapshot = payload();

    refreshing = true;
    error = '';

    try {
      const preview = await previewRequestPrices(snapshot);

      if (!priceSequence.isCurrent(token)) {
        return;
      }

      if (!preview.enabled) {
        priceType = null;

        return;
      }

      const updates = buildPriceUpdates(keys, preview.items.map((row) => row.price));

      if (updates === null) {
        error = 'Не удалось обновить цены: неполный ответ сервера';

        return;
      }

      priceType = preview.type;
      cart.applyPrices(updates);
    } catch (cause) {
      if (!priceSequence.isCurrent(token)) {
        return;
      }

      error = cause instanceof ApiError ? cause.message : 'Не удалось обновить цены';
    } finally {
      if (priceSequence.isCurrent(token)) {
        refreshing = false;
      }
    }
  }

  $effect(() => {
    void appSettings.pricesEnabled;
    void cartSignature;

    untrack(() => {
      void refreshPrices();
    });
  });

  function rowSum(index: number): number | null {
    const item = cart.items[index];

    if (!item || item.price === null || item.price === undefined) {
      return null;
    }

    const quantity = quantityForPrice({
      price_unit: item.price_unit,
      unit_sale: item.unit_sale ?? item.unit,
      unit_storage: item.unit_storage ?? item.unit,
      quantity_sale: item.quantity,
      quantity_storage: toStorage(item.quantity, conversionFactor(item))
    });

    return Number((item.price * quantity).toFixed(2));
  }

  function quantityText(index: number): string {
    const item = cart.items[index];

    if (!item) {
      return '';
    }

    const value = item.quantity.toLocaleString('ru-RU', { maximumFractionDigits: 3 });
    const unit = unitSale(item) || item.unit;

    return unit ? `${value} ${unit}` : value;
  }

  function announceQuantity(index: number): void {
    const item = cart.items[index];

    if (item) {
      cartAnnouncement = `${item.name}, ${item.warehouseName}: ${quantityText(index)}`;
    }
  }

  function stepQuantity(index: number, delta: number): void {
    const item = cart.items[index];

    if (!item) {
      return;
    }

    const next = item.quantity + delta;

    // Нулевое значение — не уходим в минус: предлагаем удалить позицию.
    if (next <= 0) {
      askRemove(index, true);
      return;
    }

    cart.setQuantityAt(index, roundToStep(next, qtyStep(item), qtyMin(item)));
    announceQuantity(index);
  }

  function setQuantityAt(index: number, raw: string): void {
    const value = Number(raw.replace(',', '.'));

    if (!Number.isFinite(value) || value <= 0) {
      // Нулевое значение в поле — предлагаем удалить позицию из корзины.
      askRemove(index, true);
      return;
    }

    // Округлённое значение может совпасть с текущим — синхронизируем поле в любом случае.
    const item = cart.items[index];
    const rounded = item ? roundToStep(value, qtyStep(item), qtyMin(item)) : value;
    cart.setQuantityAt(index, rounded);

    const input = document.querySelector<HTMLInputElement>(`.qty[data-index="${index}"]`);

    if (input) {
      input.value = String(cart.items[index]?.quantity ?? rounded);
    }

    announceQuantity(index);
  }

  async function removeItem(index: number): Promise<void> {
    const item = cart.items[index];

    if (!item) {
      return;
    }

    cart.remove(index);
    cartAnnouncement = `${item.name} удалён из корзины. Осталось ${cart.count} поз.`;
    await tick();
    const next =
      document.querySelectorAll<HTMLButtonElement>('.del')[Math.min(index, cart.count - 1)] ??
      document.querySelector<HTMLButtonElement>('.empty button');

    next?.focus();
  }

  async function clearCart(): Promise<void> {
    cart.clear();
    priceType = null;
    confirmClear = false;
    cartAnnouncement = 'Корзина очищена';
    await tick();
    document.querySelector<HTMLButtonElement>('.empty button')?.focus();
  }

  function askRemove(index: number, fromZero: boolean): void {
    removeState = { index, fromZero };
  }

  async function confirmRemove(): Promise<void> {
    const state = removeState;
    removeState = null;

    if (state === null) {
      return;
    }

    await removeItem(state.index);
  }

  function cancelRemove(): void {
    const state = removeState;
    removeState = null;

    // Запрос из ввода (нулевое значение) — отказ означает возврат к минимуму.
    if (state !== null && state.fromZero) {
      const item = cart.items[state.index];
      const restored = item ? qtyMin(item) : 1;
      cart.setQuantityAt(state.index, restored);

      // Магазин может быть уже равен минимуму — синхронизируем поле вручную.
      const input = document.querySelector<HTMLInputElement>(`.qty[data-index="${state.index}"]`);

      if (input) {
        input.value = String(restored);
      }

      announceQuantity(state.index);
    }
  }

  function checkout(): void {
    router.navigate('/requests/new?from=cart');
  }
</script>

<section class="page">
  <PageToolbar>
    {#snippet title()}
      Корзина {#if cart.count > 0}<span class="count">{cart.count} поз.</span>{/if}
    {/snippet}
  </PageToolbar>

  <div class="sr-only" role="status" aria-live="polite">{cartAnnouncement}</div>

  {#if error}
    <div class="alert" role="alert">{error}</div>
  {/if}

  {#if cart.items.length === 0}
    <div class="card empty">
      <Icon name="cart" size={36} />
      <h2>Корзина пуста</h2>
      <p class="muted">
        Выберите номенклатуру в разделе «Номенклатура» — из корзины оформляется заявка.
      </p>
      <Button variant="ghost" onclick={() => router.navigate('/stocks')}>
        Перейти к остаткам
      </Button>
    </div>
  {:else}
    <div class="card">
      <div class="row-head" class:with-prices={pricesEnabled} aria-hidden="true">
        <span>Наименование</span>
        <span>Количество</span>
        {#if pricesEnabled}
          <span class="num">Цена</span>
          <span class="num">Сумма</span>
        {/if}
        <span></span>
      </div>

      <div class="rows">
        {#each cart.items as item, index (item.warehouseId + '|' + item.name)}
          <div class="row" class:with-prices={pricesEnabled}>
            <div class="info">
              <span class="name">{item.name}</span>
              {#if item.warehouseName}<span class="wh">{item.warehouseName}</span>{/if}
            </div>

            <div
              class="qty-box"
              role="group"
              aria-label={`Количество: ${item.name}, ${item.warehouseName}`}
            >
              <button
                type="button"
                class="step"
                title="Уменьшить количество"
                aria-label={`Уменьшить: ${item.name}, ${item.warehouseName}`}
                onclick={() => stepQuantity(index, -qtyStep(item))}
              >
                <Icon name="minus" size={14} />
              </button>
              <input
                class="qty"
                data-index={index}
                type="number"
                inputmode="decimal"
                min={qtyMin(item)}
                step={qtyStep(item)}
                value={item.quantity}
                aria-label={`Количество: ${item.name}, ${item.warehouseName}`}
                onchange={(event) => setQuantityAt(index, event.currentTarget.value)}
              />
              {#if unitSale(item) || item.unit}<span class="unit">{unitSale(item) || item.unit}</span>{/if}
              <button
                type="button"
                class="step"
                title="Увеличить количество"
                aria-label={`Увеличить: ${item.name}, ${item.warehouseName}`}
                onclick={() => stepQuantity(index, qtyStep(item))}
              >
                <Icon name="plus" size={14} />
              </button>
            </div>

            {#if pricesEnabled}
              <span class="price num">
                <span class="sr-only">Цена: </span>{formatPrice(item.price ?? null)}
              </span>
              <span class="sum num">
                <span class="sr-only">Сумма: </span>{formatPrice(rowSum(index))}
              </span>
            {/if}

            <button
              type="button"
              class="del"
              title="Убрать из корзины"
              aria-label={`Убрать: ${item.name}, ${item.warehouseName}`}
              onclick={() => askRemove(index, false)}
            >
              <Icon name="trash" size={16} />
            </button>
          </div>
        {/each}
      </div>

      <div class="foot">
        {#if pricesEnabled}
          <div class="totals">
            <span class="muted" role="status">
              Цены: {priceType?.title ?? (refreshing ? 'обновление…' : 'по минимальной цене')}
              {#if cart.missingPriceCount > 0}
                · у {cart.missingPriceCount} поз. цена не задана
              {/if}
            </span>
            <span class="total">Итого: {formatPrice(cart.total)}</span>
          </div>
        {/if}

        <div class="actions">
          <Button variant="ghost" size="lg" onclick={() => (confirmClear = true)}>Очистить корзину</Button>
          <Button
            size="lg"
            disabled={!appSettings.salesEnabled}
            ariaDescribedby={!appSettings.salesEnabled ? 'checkout-disabled' : undefined}
            onclick={checkout}
          >
            Оформить заявку
          </Button>
        </div>

        {#if !appSettings.salesEnabled}
          <p class="muted" id="checkout-disabled">
            Продажи отключены — оформление заявок недоступно.
          </p>
        {/if}
      </div>
    </div>
  {/if}
</section>

<Modal
  open={confirmClear}
  title="Очистить корзину?"
  onclose={() => (confirmClear = false)}
>
  <p class="muted">Будут удалены все позиции — {cart.count} поз.</p>
  <div class="modal-actions">
    <Button variant="ghost" onclick={() => (confirmClear = false)}>Отмена</Button>
    <Button variant="danger" onclick={() => void clearCart()}>Очистить</Button>
  </div>
</Modal>

<Modal
  open={removeState !== null}
  title="Удалить позицию из списка?"
  onclose={() => cancelRemove()}
>
  <p class="muted">Позиция будет удалена из корзины.</p>
  <div class="modal-actions">
    <Button variant="ghost" onclick={() => cancelRemove()}>Отмена</Button>
    <Button variant="danger" onclick={() => void confirmRemove()}>Удалить</Button>
  </div>
</Modal>

<style>
  .page {
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
  }

  .count {
    color: var(--muted);
    font-size: 14px;
  }

  .card {
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
    padding: var(--space-5);
    box-shadow: var(--shadow-sm);
  }

  .empty {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: var(--space-2);
    padding: var(--space-6) var(--space-5);
    color: var(--muted);
    text-align: center;
  }

  .empty h2 {
    margin: 0;
    color: var(--text);
    font-size: 17px;
  }

  .muted {
    margin: 0;
    color: var(--muted);
    font-size: 13px;
  }

  .rows {
    display: flex;
    flex-direction: column;
  }

  .row-head,
  .row {
    display: grid;
    grid-template-columns: minmax(0, 1fr) 184px 32px;
    align-items: center;
    gap: var(--space-3);
  }

  .row-head.with-prices,
  .row.with-prices {
    grid-template-columns: minmax(0, 1fr) 184px 104px 116px 32px;
  }

  .row-head {
    padding-bottom: var(--space-2);
    border-bottom: 1px solid var(--border);
    color: var(--muted);
    font-size: var(--font-sm);
  }

  .row {
    padding: var(--space-3) 0;
    border-bottom: 1px solid var(--border-secondary);
    font-size: var(--font-md);
  }

  .row:last-child {
    border-bottom: none;
  }

  .info {
    display: flex;
    flex-direction: column;
    gap: 2px;
    min-width: 0;
  }

  .name {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .wh {
    color: var(--muted);
    font-size: var(--font-sm);
  }

  .qty-box {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    height: var(--control-height);
    padding: 0 4px;
    background: var(--surface);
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

  .step:hover {
    background: var(--fill-hover);
    color: var(--primary);
  }

  .qty {
    flex: 0 0 52px;
    width: 52px;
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

  .qty::-webkit-inner-spin-button,
  .qty::-webkit-outer-spin-button {
    margin: 0;
    -webkit-appearance: none;
  }

  .unit {
    color: var(--muted);
    font-size: var(--font-sm);
    white-space: nowrap;
  }

  .num {
    font-variant-numeric: tabular-nums;
    text-align: right;
    white-space: nowrap;
  }

  .sum {
    font-weight: 600;
  }

  .del {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 32px;
    height: 32px;
    padding: 0;
    border: none;
    border-radius: var(--radius-sm);
    background: transparent;
    color: var(--muted);
    cursor: pointer;
  }

  .del:hover {
    background: var(--danger-bg);
    color: var(--danger);
  }

  .foot {
    position: sticky;
    bottom: 0;
    z-index: 2;
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
    margin-top: var(--space-4);
    padding-top: var(--space-3);
    padding-bottom: env(safe-area-inset-bottom);
    border-top: 1px solid var(--border-secondary);
    background: var(--surface);
  }

  .totals {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    justify-content: space-between;
    gap: var(--space-2);
  }

  .total {
    font-size: 17px;
    font-weight: 700;
  }

  .actions {
    display: flex;
    flex-wrap: wrap;
    justify-content: flex-end;
    gap: var(--space-2);
  }

  .alert {
    padding: 8px 12px;
    border-radius: var(--radius-sm);
    background: var(--danger-bg);
    color: var(--danger);
    font-size: 13px;
  }

  @media (pointer: coarse) {
    .step,
    .del {
      min-width: 44px;
      min-height: 44px;
    }

    .qty-box,
    .qty {
      min-height: 44px;
    }

    .row {
      min-height: 56px;
    }
  }

  /* Мобильная навигация AppShell показывается до 767 px. */
  @media (max-width: 767px) {
    .foot {
      bottom: calc(64px + env(safe-area-inset-bottom));
    }
  }

  @media (max-width: 720px) {
    .row-head {
      display: none;
    }

    .row,
    .row.with-prices {
      display: flex;
      flex-wrap: wrap;
      gap: var(--space-2);
    }

    .info {
      flex: 1 1 100%;
    }

    .price,
    .sum {
      flex: 1 1 40px;
      text-align: left;
    }

    .del {
      margin-left: auto;
    }

    .actions :global(button) {
      flex: 1 1 auto;
    }
  }
</style>
