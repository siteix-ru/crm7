import { describe, expect, it } from 'vitest';
import { clientType, clientTypeFields, clientTypeLabel } from './client-types';

describe('client types', () => {
  it('falls back to individual for unknown values', () => {
    expect(clientType('')).toBe('individual');
    expect(clientType(null)).toBe('individual');
    expect(clientTypeLabel('ip')).toBe('ИП');
  });

  it('hides company and inn for individuals', () => {
    const fields = clientTypeFields('individual');

    expect(fields.company.show).toBe(false);
    expect(fields.inn.show).toBe(false);
    expect(fields.name.label).toBe('ФИО');
  });

  it('requires company and 10-digit inn for legal entities', () => {
    const fields = clientTypeFields('legal');

    expect(fields.company.required).toBe(true);
    expect(fields.inn.required).toBe(true);
    expect(fields.inn.hint).toBe('10 цифр');
    expect(fields.name.label).toBe('Контактное лицо');
  });

  it('requires 12-digit inn for IP and self-employed', () => {
    expect(clientTypeFields('ip').inn.hint).toBe('12 цифр');
    expect(clientTypeFields('self_employed').inn.hint).toBe('12 цифр');
  });
});
