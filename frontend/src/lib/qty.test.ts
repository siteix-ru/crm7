import { describe, expect, it } from 'vitest';
import { conversionFactor, fromStorage, qtyMin, qtyStep, roundToStep, toStorage, unitSale, unitStorage } from './qty';

describe('qty helpers', () => {
  it('applies per-item defaults', () => {
    expect(qtyStep({})).toBe(0.001);
    expect(qtyMin({})).toBe(0.001);
    expect(qtyStep({ qtyStep: 1 })).toBe(1);
    expect(qtyMin({ qtyMin: 0.5 })).toBe(0.5);
    expect(conversionFactor({})).toBe(1);
    expect(conversionFactor({ conversionFactor: 1e-6 })).toBe(1e-6);
  });

  it('rounds to step, not below min', () => {
    expect(roundToStep(0.0004, 0.001, 0.001)).toBe(0.001);
    expect(roundToStep(1.4, 1, 1)).toBe(1);
    expect(roundToStep(1.5, 1, 1)).toBe(2);
    expect(roundToStep(0.4, 0.5, 0.5)).toBe(0.5);
  });

  it('converts sale <-> storage', () => {
    // литры хранение, мл продажа по 1 ml: 1 l = 1000 ml -> 1 ml = 1e-3 l
    expect(toStorage(1, 1e-3)).toBeCloseTo(1e-3, 9);
    expect(toStorage(1, 1e-3)).toBe(0.001);
    expect(toStorage(1000, 1e-3)).toBe(1);
    expect(fromStorage(1, 1e-3)).toBe(1000); // 1 l -> 1000 ml
    // тонны хранение, граммы продажа: 1 t = 1e6 g -> 1 g = 1e-6 t.
    // С точностью 10 знаков (DECIMAL(30,10)) значение сохраняется, а не обнуляется.
    expect(toStorage(1, 1e-6)).toBe(0.000001);
    expect(fromStorage(0.000001, 1e-6)).toBe(1);
    expect(toStorage(1000, 1e-6)).toBeCloseTo(1e-3, 9); // 1 kg = 1000 g -> 1e-3 t
  });

  it('resolves units with fallback', () => {
    expect(unitSale({ unit: 't', unitSale: 'g' })).toBe('g');
    expect(unitSale({ unit: 't' })).toBe('t');
    expect(unitStorage({ unit: 't', unitStorage: 'kg', unitSale: 'g' })).toBe('kg');
    expect(unitStorage({ unitSale: 'g' })).toBe('g');
  });
});
