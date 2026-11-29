export type ItemsSortKey =
  | 'natural'
  | 'name_asc'
  | 'name_desc'
  | 'warehouse_asc'
  | 'warehouse_desc'
  | 'qty_desc'
  | 'qty_asc';

export interface SortableItem {
  name: string;
  quantity: number;
  warehouse_name?: string | null;
}

export const ITEMS_SORT_OPTIONS: { value: ItemsSortKey; label: string }[] = [
  { value: 'natural', label: 'Сортировка' },
  { value: 'name_asc', label: 'Название: А–Я' },
  { value: 'name_desc', label: 'Название: Я–А' },
  { value: 'warehouse_asc', label: 'Склад: А–Я' },
  { value: 'warehouse_desc', label: 'Склад: Я–А' },
  { value: 'qty_desc', label: 'Количество: по убыванию' },
  { value: 'qty_asc', label: 'Количество: по возрастанию' }
];


type Comparator = (a: SortableItem, b: SortableItem) => number;

function warehouseText(item: SortableItem): string {
  return (item.warehouse_name ?? '').trim();
}

function byName(a: SortableItem, b: SortableItem): number {
  return a.name.localeCompare(b.name, 'ru');
}

const comparators: Record<Exclude<ItemsSortKey, 'natural'>, Comparator> = {
  name_asc: byName,
  name_desc: (a, b) => byName(b, a),
  warehouse_asc: (a, b) => warehouseText(a).localeCompare(warehouseText(b), 'ru'),
  warehouse_desc: (a, b) => warehouseText(b).localeCompare(warehouseText(a), 'ru'),
  qty_desc: (a, b) => b.quantity - a.quantity,
  qty_asc: (a, b) => a.quantity - b.quantity
};

export function sortItems<T extends SortableItem>(items: T[], sort: ItemsSortKey | string): T[] {
  const terms = String(sort)
    .split(',')
    .map((term) => term.trim())
    .filter((term) => term !== '' && term !== 'natural');

  if (terms.length === 0) {
    return items;
  }

  return [...items].sort((a, b) => {
    for (const term of terms) {
      const comparator = comparators[term as Exclude<ItemsSortKey, 'natural'>];

      if (comparator) {
        const result = comparator(a, b);

        if (result !== 0) {
          return result;
        }
      }
    }

    // Стабильный последний критерий — только здесь, чтобы не перебивать остальные термины.
    return byName(a, b);
  });
}
