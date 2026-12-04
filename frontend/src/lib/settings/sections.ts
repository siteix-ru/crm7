import { auth } from '../stores/auth.svelte';
import { appSettings } from '../stores/app-settings.svelte';

/**
 * Реестр разделов настроек.
 *
 * Каждый раздел — самостоятельная страница и самостоятельный пункт бокового меню
 * приложения (группа «Система»). Здесь же описан доступ: и видимость пункта меню,
 * и проверка права на самой странице читают одно и то же правило.
 */
export type SettingsSection =
  | 'modules'
  | 'mail'
  | 'messengers'
  | 'docs'
  | 'database'
  | 'updates';

export interface SettingsSectionDef {
  code: SettingsSection;
  title: string;
  /** Идентификатор иконки из `Icon.svelte`. */
  icon: string;
  /** id пункта в `NavigationRegistry` — для подсветки активного раздела. */
  navId: string;
  /** Базовый адрес раздела. */
  path: string;
  /** Адрес раздела с подразделом (если раздел требует `sub`). */
  route: (sub?: string) => string;
  /** Первое посещение раздела ведёт сюда. */
  defaultRoute: () => string;
}

/**
 * Права, открывающие раздел. Пустой список — раздел виден всем
 * авторизованным (сейчас таких нет).
 */
const SECTION_CAPABILITIES: Record<SettingsSection, string[]> = {
  modules: ['roles.manage'],
  mail: ['mail.manage', 'mail.send'],
  messengers: ['messengers.manage'],
  docs: ['settings.manage'],
  database: ['roles.manage'],
  updates: ['roles.manage']
};

/** Подразделы, которые открываются по умолчанию. */
const SECTION_DEFAULT_SUB: Partial<Record<SettingsSection, string>> = {
  modules: 'requests',
  mail: 'smtp',
  messengers: 'max'
};

export const settingsSections: SettingsSectionDef[] = [
  {
    code: 'modules',
    title: 'Модули',
    icon: 'types',
    navId: 'settings-modules',
    path: '/settings/modules',
    route: (sub) => `/settings/modules/${sub ?? SECTION_DEFAULT_SUB.modules}`,
    defaultRoute: () => `/settings/modules/${SECTION_DEFAULT_SUB.modules}`
  },
  {
    code: 'mail',
    title: 'Почта',
    icon: 'mail',
    navId: 'settings-mail',
    path: '/settings/mail',
    route: (sub) => `/settings/mail/${sub ?? SECTION_DEFAULT_SUB.mail}`,
    defaultRoute: () => `/settings/mail/${SECTION_DEFAULT_SUB.mail}`
  },
  {
    code: 'messengers',
    title: 'Мессенджеры',
    icon: 'send',
    navId: 'settings-messengers',
    path: '/settings/messengers',
    route: (sub) => `/settings/messengers/${sub ?? SECTION_DEFAULT_SUB.messengers}`,
    defaultRoute: () => `/settings/messengers/${SECTION_DEFAULT_SUB.messengers}`
  },
  {
    code: 'docs',
    title: 'Документы',
    icon: 'requests',
    navId: 'settings-docs',
    path: '/settings/docs',
    route: (sub) => (sub ? `/settings/docs/${encodeURIComponent(sub)}` : '/settings/docs'),
    defaultRoute: () => '/settings/docs'
  },
  {
    code: 'database',
    title: 'База данных',
    icon: 'database',
    navId: 'settings-database',
    path: '/settings/database',
    route: () => '/settings/database',
    defaultRoute: () => '/settings/database'
  },
  {
    code: 'updates',
    title: 'Обновления',
    icon: 'refresh',
    navId: 'settings-updates',
    path: '/settings/updates',
    route: () => '/settings/updates',
    defaultRoute: () => '/settings/updates'
  }
];

export function sectionByCode(code: string): SettingsSectionDef | null {
  return settingsSections.find((section) => section.code === code) ?? null;
}

/** Может ли текущий пользователь открыть раздел. */
export function canOpenSection(code: SettingsSection): boolean {
  const required = SECTION_CAPABILITIES[code];

  if (required.length === 0) {
    return true;
  }

  return required.some((capability) => auth.can(capability));
}

/** Разделы, доступные текущему пользователю, в порядке меню. */
export function visibleSections(): SettingsSectionDef[] {
  return settingsSections.filter((section) => canOpenSection(section.code));
}

/** Первый доступный раздел — цель редиректа с `/settings`. */
export function firstVisibleRoute(): string {
  const first = visibleSections()[0];

  return first ? first.defaultRoute() : '/about';
}

/** Есть ли у пользователя хотя бы один раздел настроек. */
export function hasAnySettingsSection(): boolean {
  return visibleSections().length > 0;
}

/**
 * Подпись раздела для шапки. Модуль подставляет название модуля,
 * поэтому у него заголовок приходит из данных, а не из реестра.
 */
export function sectionTitle(code: SettingsSection): string {
  return sectionByCode(code)?.title ?? 'Настройки';
}

/** Демо-режим: настройки доступны только для просмотра. */
export function settingsReadOnly(): boolean {
  return appSettings.demoMode;
}
