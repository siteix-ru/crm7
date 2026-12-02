import { cartItemKey, type CartPriceUpdate } from '../cart-prices';
import { conversionFactor, quantityForPrice, toStorage } from '../qty';

export interface CartItem {
  warehouseId: number;
  warehouseName: string;
  name: string;
  unit: string;
  quantity: number;
  stockLevelId?: number | null;
  price?: number | null;
  /** docs/quantity-units-spec.md */
  qty_step?: number;
  qty_min?: number;
  unit_sale?: string;
  unit_storage?: string;
  conversion_factor?: number;
  price_unit?: string | null;
}

const STORAGE_PREFIX = 'crm.cart';

function storageKey(userId: number | null): string {
  return userId === null ? `${STORAGE_PREFIX}.guest` : `${STORAGE_PREFIX}.${userId}`;
}

function read(userId: number | null): CartItem[] {
  try {
    const raw = localStorage.getItem(storageKey(userId));

    if (!raw) {
      return [];
    }

    const parsed = JSON.parse(raw) as CartItem[];

    return Array.isArray(parsed) ? parsed.filter((item) => item && item.name) : [];
  } catch {
    return [];
  }
}

class CartStore {
  private userId: number | null = null;

  items = $state<CartItem[]>(read(null));

  setUser(userId: number | null): void {
    if (this.userId === userId) {
      return;
    }

    this.userId = userId;
    this.items = read(userId);
  }

  get count(): number {
    return this.items.length;
  }

  get total(): number {
    const sum = this.items.reduce((value, item) => {
      if (item.price === null || item.price === undefined) {
        return value;
      }

      // Цена задана за price_unit; количество в корзине — в единице продажи.
      const quantity = quantityForPrice({
        price_unit: item.price_unit,
        unit_sale: item.unit_sale ?? item.unit,
        unit_storage: item.unit_storage ?? item.unit,
        quantity_sale: item.quantity,
        quantity_storage: toStorage(item.quantity, conversionFactor(item))
      });

      return value + item.price * quantity;
    }, 0);

    return Number(sum.toFixed(2));
  }

  get missingPriceCount(): number {
    return this.items.filter((item) => item.price === null || item.price === undefined).length;
  }

  add(item: CartItem): void {
    const quantity = Math.max(0.001, item.quantity);
    const existing = this.items.find(
      (row) => row.name === item.name && row.warehouseId === item.warehouseId
    );

    if (existing) {
      existing.quantity = Number((existing.quantity + quantity).toFixed(3));

      if (item.price !== undefined) {
        existing.price = item.price;
      }
    } else {
      this.items = [...this.items, { ...item, quantity }];
    }

    this.persist();
  }

  applyPrices(updates: CartPriceUpdate[]): void {
    const byKey = new Map(updates.map((update) => [update.key, update.price]));

    if (byKey.size === 0) {
      return;
    }

    let changed = false;
    const items = this.items.map((item) => {
      const key = cartItemKey(item);

      if (!byKey.has(key)) {
        return item;
      }

      const price = byKey.get(key) ?? null;

      if (item.price === price) {
        return item;
      }

      changed = true;

      return { ...item, price };
    });

    if (!changed) {
      return;
    }

    this.items = items;
    this.persist();
  }

  remove(index: number): void {
    this.items = this.items.filter((_, i) => i !== index);
    this.persist();
  }

  quantityOf(warehouseId: number, name: string): number {
    const item = this.items.find((row) => row.name === name && row.warehouseId === warehouseId);

    return item ? item.quantity : 0;
  }

  increaseAt(warehouseId: number, name: string): void {
    const index = this.indexOf(warehouseId, name);

    if (index < 0) {
      return;
    }

    const items = [...this.items];
    items[index] = { ...items[index], quantity: Number((items[index].quantity + 1).toFixed(3)) };
    this.items = items;
    this.persist();
  }

  decreaseAt(warehouseId: number, name: string): void {
    const index = this.indexOf(warehouseId, name);

    if (index < 0) {
      return;
    }

    // Удаление — явное действие: минус не должен ронять позицию ниже минимума.
    this.setQuantityAt(index, this.items[index].quantity - 1);
  }

  setQuantityAt(index: number, quantity: number): void {
    const item = this.items[index];

    if (!item || !Number.isFinite(quantity)) {
      return;
    }

    const qtyMin = typeof item.qty_min === 'number' && item.qty_min > 0 ? item.qty_min : 0.001;
    const next = Number(Math.max(qtyMin, quantity).toFixed(3));

    if (next === item.quantity) {
      return;
    }

    const items = [...this.items];
    items[index] = { ...item, quantity: next };
    this.items = items;
    this.persist();
  }

  private indexOf(warehouseId: number, name: string): number {
    return this.items.findIndex((row) => row.name === name && row.warehouseId === warehouseId);
  }

  clear(): void {
    this.items = [];
    this.persist();
  }

  toText(): string {
    if (this.items.length === 0) {
      return '';
    }

    const lines = this.items.map(
      (item) =>
        `— ${item.name}: ${item.quantity.toLocaleString('ru-RU', { maximumFractionDigits: 3 })} ${item.unit_sale ?? item.unit}`.trim() +
        ` (${item.warehouseName})`
    );

    return 'Номенклатура со склада:\n' + lines.join('\n');
  }

  private persist(): void {
    try {
      localStorage.setItem(storageKey(this.userId), JSON.stringify(this.items));
    } catch {
      // приватный режим — корзина живёт до перезагрузки
    }
  }
}

export const cart = new CartStore();
