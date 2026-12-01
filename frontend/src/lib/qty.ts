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
export const STORAGE_PRECISION = 5;

/** Per-item настройки количества. */
export interface QtyMeta {
  unit?: string;
  unitStorage?: string;
  unitSale?: string;
  qtyStep?: number;
  qtyMin?: number;
  conversionFactor?: number;
  priceUnit?: string | null;
  // snake_case (backend / CartItem / StockLevel)
  unit_storage?: string;
  unit_sale?: string;
  qty_step?: number;
  qty_min?: number;
  conversion_factor?: number;
  sale_to_storage_factor?: number;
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
