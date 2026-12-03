import { describe, expect, it } from 'vitest';
import { badgeForRoute, pageBadges, settingsBadgeId } from './page-badges';

const badges = {
  '/': { id: 'HOME', task: '' },
  '/requests': { id: 'REQ-LIST', task: '  фильтры  ' },
  '/requests/new': { id: 'REQ-NEW', task: '' },
  '/requests/:id': { id: 'REQ-CARD', task: '' },
  '/warehouses/:id/edit': { id: 'WH-EDIT', task: '' },
  '/warehouses/:id': { id: 'WH-VIEW', task: '' },
  '/hidden': { id: '', task: 'не показывать' }
};

describe('badgeForRoute', () => {
  it('matches exact routes', () => {
    expect(badgeForRoute('/requests', badges)).toEqual({
      route: '/requests',
      id: 'REQ-LIST',
      task: 'фильтры'
    });
  });

  it('prefers an exact route over a pattern', () => {
    expect(badgeForRoute('/requests/new', badges)?.id).toBe('REQ-NEW');
  });

  it('matches dynamic routes', () => {
    expect(badgeForRoute('/requests/42', badges)?.id).toBe('REQ-CARD');
  });

  it('prefers a more specific pattern', () => {
    expect(badgeForRoute('/warehouses/5/edit', badges)?.id).toBe('WH-EDIT');
    expect(badgeForRoute('/warehouses/5', badges)?.id).toBe('WH-VIEW');
  });

  it('hides a badge with an empty id', () => {
    expect(badgeForRoute('/hidden', badges)).toBeNull();
  });

  it('returns null for unknown routes', () => {
    expect(badgeForRoute('/unknown', badges)).toBeNull();
  });

  it('has a badge for the stock import page', () => {
    expect(badgeForRoute('/stocks/import')?.id).toBe('STK-IMPORT');
  });

  it('builds a separate badge for each settings tab', () => {
    expect(settingsBadgeId('general')).toBe('SETTINGS-GENERAL');
    expect(settingsBadgeId('modules', 'manager_assign')).toBe(
      'SETTINGS-MODULES-MANAGER-ASSIGN'
    );
    expect(settingsBadgeId('mail', 'smtp')).toBe('SETTINGS-MAIL-SMTP');
    expect(settingsBadgeId('messengers', 'max')).toBe('SETTINGS-MESSENGERS-MAX');
  });

  it('covers the settings subsections with channel tabs', () => {
    expect(badgeForRoute('/settings/messengers')?.id).toBe('SETTINGS-MESSENGERS');
    expect(badgeForRoute('/settings/messengers/max')?.id).toBe('SETTINGS-MESSENGERS-DETAIL');
    expect(badgeForRoute('/settings/messengers/telegram')?.id).toBe(
      'SETTINGS-MESSENGERS-DETAIL'
    );
  });

  it('covers every route registered for the app', () => {
    expect(pageBadges['/requests/:id'].id).toBe('REQ-CARD');
    expect(badgeForRoute('/stocks/items/7/edit')?.id).toBe('STK-ITEM-EDIT');
    expect(badgeForRoute('/stocks/types')?.id).toBe('STK-TYPES');
    expect(badgeForRoute('/stocks/types/new')?.id).toBe('STK-TYPE-NEW');
    expect(badgeForRoute('/stocks/types/5')?.id).toBe('STK-TYPE-EDIT');
    expect(badgeForRoute('/legal/privacy')?.id).toBe('LEGAL');
    expect(badgeForRoute('/clients/new')?.id).toBe('CLI-NEW');
    expect(badgeForRoute('/clients/5')?.id).toBe('CLI-CARD');
    expect(badgeForRoute('/staff/new')?.id).toBe('STAFF-NEW');
    expect(badgeForRoute('/staff/5')?.id).toBe('STAFF-CARD');
  });
});
