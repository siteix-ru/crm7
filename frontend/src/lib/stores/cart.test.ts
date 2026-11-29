import { beforeEach, describe, expect, it } from 'vitest';
import { cartItemKey } from '../cart-prices';
import { cart } from './cart.svelte';

const item = {
  warehouseId: 1,
  warehouseName: 'Склад Москва',
  name: 'Товар Тестовый',
  unit: 'шт',
  quantity: 1
};

describe('cart store', () => {
  beforeEach(() => {
    cart.setUser(null);
    cart.clear();
  });

  it('keeps carts of different users apart', () => {
    cart.setUser(1);
    cart.clear();
    cart.add(item);

    expect(cart.count).toBe(1);

    cart.setUser(2);
    expect(cart.count).toBe(0);

    cart.setUser(1);
    expect(cart.count).toBe(1);
  });

  it('adds items and merges duplicates', () => {
    cart.add(item);
    expect(cart.quantityOf(1, 'Товар Тестовый')).toBe(1);

    cart.add({ ...item, quantity: 2 });
    expect(cart.items.length).toBe(1);
    expect(cart.quantityOf(1, 'Товар Тестовый')).toBe(3);
  });

  it('keeps the same product from different warehouses apart', () => {
    cart.add(item);
    cart.add({ ...item, warehouseId: 2, warehouseName: 'Склад Белореченск' });

    expect(cart.items.length).toBe(2);
    expect(cart.quantityOf(1, 'Товар Тестовый')).toBe(1);
    expect(cart.quantityOf(2, 'Товар Тестовый')).toBe(1);
    expect(cart.quantityOf(3, 'Товар Тестовый')).toBe(0);
  });

  it('increases and decreases quantity', () => {
    cart.add(item);

    cart.increaseAt(1, 'Товар Тестовый');
    expect(cart.quantityOf(1, 'Товар Тестовый')).toBe(2);

    cart.decreaseAt(1, 'Товар Тестовый');
    expect(cart.quantityOf(1, 'Товар Тестовый')).toBe(1);
  });

  it('clamps quantity instead of silently removing the row', () => {
    cart.add(item);
    cart.decreaseAt(1, 'Товар Тестовый');

    expect(cart.items.length).toBe(1);
    expect(cart.quantityOf(1, 'Товар Тестовый')).toBe(0.001);
  });

  it('sets a fractional quantity', () => {
    cart.add(item);
    cart.setQuantityAt(0, 1.5);

    expect(cart.quantityOf(1, 'Товар Тестовый')).toBe(1.5);

    cart.setQuantityAt(0, -2);
    expect(cart.quantityOf(1, 'Товар Тестовый')).toBe(0.001);
  });

  it('removes a row by index', () => {
    cart.add(item);
    cart.add({ ...item, warehouseId: 2, warehouseName: 'Склад Белореченск' });
    cart.remove(0);

    expect(cart.items.length).toBe(1);
    expect(cart.items[0].warehouseId).toBe(2);
  });

  it('keeps and updates prices when merging', () => {
    cart.add({ ...item, price: 100 });
    expect(cart.items[0].price).toBe(100);

    cart.add({ ...item, quantity: 2, price: 120 });
    expect(cart.items.length).toBe(1);
    expect(cart.items[0].price).toBe(120);
    expect(cart.total).toBe(360);
  });

  it('applies refreshed prices by stable cart key', () => {
    cart.add({ ...item, price: 100 });
    cart.add({ ...item, warehouseId: 2, price: null });

    expect(cart.missingPriceCount).toBe(1);

    cart.applyPrices([
      { key: cartItemKey(item), price: 150 },
      { key: cartItemKey({ ...item, warehouseId: 2 }), price: 200 }
    ]);

    expect(cart.items[0].price).toBe(150);
    expect(cart.items[1].price).toBe(200);
    expect(cart.total).toBe(350);
    expect(cart.missingPriceCount).toBe(0);
  });

  it('ignores prices for rows that are no longer in the cart', () => {
    cart.add({ ...item, price: 100 });
    cart.add({ ...item, warehouseId: 2, warehouseName: 'Склад Белореченск', price: 120 });

    cart.remove(0);
    cart.applyPrices([
      { key: cartItemKey(item), price: 999 },
      { key: cartItemKey({ ...item, warehouseId: 2 }), price: 250 }
    ]);

    expect(cart.items).toHaveLength(1);
    expect(cart.items[0].price).toBe(250);
    expect(cart.total).toBe(250);
  });

  it('keeps existing prices when updates contain unknown keys', () => {
    cart.add({ ...item, price: 100 });
    cart.applyPrices([{ key: '3|Другой товар', price: 500 }]);

    expect(cart.items[0].price).toBe(100);
  });

  it('tolerates price updates for an empty cart', () => {
    expect(() => cart.applyPrices([{ key: cartItemKey(item), price: 100 }])).not.toThrow();
    expect(cart.count).toBe(0);
  });
});
