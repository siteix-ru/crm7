import { describe, expect, it } from 'vitest';
import { cartItemToRequestItem } from './cart-request';
import { quantityForPrice } from './qty';

describe('cart item → request item', () => {
  it('keeps storage quantity when sale and storage units match (BC)', () => {
    expect(
      cartItemToRequestItem({
        warehouseId: 3,
        warehouseName: 'Склад',
        name: 'Товар',
        unit: 'шт',
        quantity: 2.5
      })
    ).toMatchObject({
      warehouse_id: 3,
      unit: 'шт',
      quantity: 2.5,
      quantity_sale: 2.5
    });
  });

  it('converts sale quantity to storage and sends both snapshots', () => {
    const item = cartItemToRequestItem({
      warehouseId: 1,
      warehouseName: 'Склад',
      name: 'Кабель',
      unit: 'коробка',
      quantity: 0.5,
      unit_sale: 'коробка',
      unit_storage: 'м',
      conversion_factor: 100
    });

    expect(item.quantity).toBe(50);
    expect(item.quantity_sale).toBe(0.5);
    expect(item.unit_sale).toBe('коробка');
    expect(item.unit).toBe('м');
  });

  it('rounds converted storage quantity to five decimals', () => {
    const item = cartItemToRequestItem({
      warehouseId: 1,
      warehouseName: 'Склад',
      name: 'Провод',
      unit: 'кг',
      quantity: 0.000001,
      unit_sale: 'т',
      unit_storage: 'кг',
      conversion_factor: 1000
    });

    expect(item.quantity).toBe(0.001);
  });
});

describe('quantity for price', () => {
  it('falls back to quantity without snapshots', () => {
    expect(quantityForPrice({ quantity: 7 })).toBe(7);
  });

  it('uses sale quantity when price unit equals sale unit', () => {
    expect(
      quantityForPrice({
        quantity: 50,
        quantity_sale: 0.5,
        unit_sale: 'коробка',
        unit_storage: 'м',
        price_unit: 'коробка'
      })
    ).toBe(0.5);
  });

  it('uses storage quantity when price unit equals storage unit', () => {
    expect(
      quantityForPrice({
        quantity: 50,
        quantity_sale: 0.5,
        unit_sale: 'коробка',
        unit_storage: 'м',
        price_unit: 'м'
      })
    ).toBe(50);
  });

  it('defaults to sale quantity when price unit is unknown', () => {
    expect(
      quantityForPrice({
        quantity: 50,
        quantity_sale: 0.5,
        unit_sale: 'коробка',
        unit_storage: 'м',
        price_unit: 'упаковка'
      })
    ).toBe(0.5);
  });

  it('uses sale quantity when price unit is empty', () => {
    expect(
      quantityForPrice({
        quantity: 50,
        quantity_sale: 0.5,
        unit_sale: 'коробка',
        unit_storage: 'м'
      })
    ).toBe(0.5);
  });
});
