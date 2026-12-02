/**
 * Чистая логика количества: единица хранения/продажи, шаг, минимум, конвертация.
 * См. docs/quantity-units-spec.md. Зеркалит api/src/Stocks/UnitConversion.php.
 *
 * Per-item поля принимаются и snake_case (backend DTO / CartItem / StockLevel:
 * qty_step, qty_min, unit_sale, unit_storage, conversion_factor, price_unit, sale_to_storage_factor),
 * и camelCase (qtyStep, qtyMin, unitSale, unitStorage, conversionFactor, priceUnit).
 */

export const DEFAULT_QTY_STEP = 0.001;
export const DEFAULT_QTY_MIN = 0.001;
export const DEFAULT_FACTOR = 1;
export const STORAGE_PRECISION = 10;

/** Per-item настройки количества. */
export interface QtyMeta {
  unit?: string;
  unitStorage?: string;
  unitSale?: string;
  qtyStep?: number | null;
  qtyMin?: number | null;
  conversionFactor?: number | null;
  priceUnit?: string | null;
  // snake_case (backend / CartItem / StockLevel)
  unit_storage?: string;
  unit_sale?: string;
  qty_step?: number | null;
  qty_min?: number | null;
  conversion_factor?: number | null;
  sale_to_storage_factor?: number | null;
  price_unit?: string | null;
}

type Meta = QtyMeta & Record<string, unknown>;

function num(v: unknown, fallback: number): number {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

export function qtyStep(meta: QtyMeta): number {
  const m = meta as Meta;
  return num(m.qtyStep ?? m.qty_step, DEFAULT_QTY_STEP);
}

export function qtyMin(meta: QtyMeta): number {
  const m = meta as Meta;
  return num(m.qtyMin ?? m.qty_min, DEFAULT_QTY_MIN);
}

export function conversionFactor(meta: QtyMeta): number {
  const m = meta as Meta;
  return num(m.conversionFactor ?? m.conversion_factor ?? m.sale_to_storage_factor, DEFAULT_FACTOR);
}

export function unitSale(meta: QtyMeta): string {
  const m = meta as Meta;
  return (m.unitSale ?? m.unit_sale ?? m.unitStorage ?? m.unit_storage ?? m.unit ?? '') as string;
}

export function unitStorage(meta: QtyMeta): string {
  const m = meta as Meta;
  return (m.unitStorage ?? m.unit_storage ?? m.unitSale ?? m.unit_sale ?? m.unit ?? '') as string;
}

/** Округление HALF_UP до N знаков. */
export function round(value: number, scale = STORAGE_PRECISION): number {
  if (!Number.isFinite(value)) {
    return 0;
  }
  const f = 10 ** scale;
  return Math.round((value + Number.EPSILON) * f) / f;
}

/** Округлить до кратного шага, не ниже минимума. */
export function roundToStep(quantity: number, step: number, min: number): number {
  const s = Number.isFinite(step) && step > 0 ? step : DEFAULT_QTY_STEP;
  const m = Number.isFinite(min) && min > 0 ? min : DEFAULT_QTY_MIN;
  let rounded = Math.round(quantity / s) * s;
  if (rounded < m) {
    rounded = m;
  }
  return round(rounded, STORAGE_PRECISION);
}

/** Единица продажи → единица хранения. */
export function toStorage(quantitySale: number, factor: number): number {
  const f = Number.isFinite(factor) && factor > 0 ? factor : DEFAULT_FACTOR;
  return round(quantitySale * f, STORAGE_PRECISION);
}

/** Единица хранения → единица продажи. */
export function fromStorage(quantityStorage: number, factor: number): number {
  const f = Number.isFinite(factor) && factor > 0 ? factor : DEFAULT_FACTOR;
  return round(quantityStorage / f, STORAGE_PRECISION);
}

/** Нормализовать введённую строку количества → число в единице продажи (с запятой/точкой). */
export function parseQty(raw: string | number): number {
  if (typeof raw === 'number') {
    return Number.isFinite(raw) ? raw : NaN;
  }
  const value = Number(raw.replace(',', '.').trim());
  return Number.isFinite(value) ? value : NaN;
}

/** Позиция для расчёта суммы: количество в единице хранения и в единице продажи. */
export interface PriceQtyInput extends QtyMeta {
  quantity?: number;
  quantity_storage?: number;
  quantityStorage?: number;
  quantity_sale?: number;
  quantitySale?: number;
}

/**
 * Количество, к которому применяется цена: `price` задана за `price_unit`
 * (зеркалит api/src/Prices/PriceQuantity.php). Без снимков единиц — `quantity`.
 */
export function quantityForPrice(item: PriceQtyInput): number {
  const m = item as Meta;
  const storage = Number(m.quantity_storage ?? m.quantityStorage ?? m.quantity ?? 0);
  const saleRaw = m.quantity_sale ?? m.quantitySale;

  if (saleRaw === null || saleRaw === undefined) {
    return Number.isFinite(storage) ? storage : 0;
  }

  const sale = Number(saleRaw);

  if (!Number.isFinite(sale)) {
    return Number.isFinite(storage) ? storage : 0;
  }

  const priceUnit = String(m.price_unit ?? m.priceUnit ?? '').trim();

  if (priceUnit === '') {
    return sale;
  }

  const saleUnit = String(m.unit_sale ?? m.unitSale ?? '').trim();
  const storageUnit = String(m.unit_storage ?? m.unitStorage ?? '').trim();

  if (saleUnit !== '' && priceUnit === saleUnit) {
    return sale;
  }

  if (storageUnit !== '' && priceUnit === storageUnit) {
    return Number.isFinite(storage) ? storage : 0;
  }

  return sale;
}
