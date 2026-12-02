/**
 * Позиция корзины → позиция заявки.
 *
 * Корзина хранит количество в единице продажи (шаг и минимум — тоже в ней),
 * а `quantity` заявки канонически живёт в единице хранения. Поэтому в API уходят
 * оба значения: `quantity_sale` (как ввёл пользователь) и `quantity` (storage).
 * См. docs/quantity-units-spec.md, Фаза 2.
 */

import type { CreateRequestItem } from './api/requests';
import { conversionFactor, toStorage, unitSale, unitStorage } from './qty';

export interface CartLikeItem {
  warehouseId: number;
  warehouseName: string;
  name: string;
  unit: string;
  quantity: number;
  stockLevelId?: number | null;
  unit_sale?: string;
  unit_storage?: string;
  conversion_factor?: number;
}

export function cartItemToRequestItem(item: CartLikeItem): CreateRequestItem {
  const quantitySale = Number(item.quantity);
  const saleUnit = unitSale(item);
  const storageUnit = unitStorage(item);

  return {
    warehouse_id: item.warehouseId,
    warehouse_name: item.warehouseName,
    stock_level_id: item.stockLevelId ?? null,
    name: item.name,
    unit: storageUnit || item.unit,
    quantity: toStorage(quantitySale, conversionFactor(item)),
    quantity_sale: quantitySale,
    unit_sale: saleUnit || undefined
  };
}
