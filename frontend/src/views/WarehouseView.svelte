<script lang="ts">
  import { onMount } from 'svelte';
  import { ApiError } from '../lib/api/client';
  import {
    getWarehouse,
    listWarehouseUsers,
    type WarehouseCardData,
    type WarehouseType,
    type WarehouseUser
  } from '../lib/api/stocks';
  import { listPriceTypes } from '../lib/api/prices';
  import type { PriceType } from '../lib/api/types';
  import { appSettings } from '../lib/stores/app-settings.svelte';
  import { router } from '../lib/router.svelte';
  import Icon from '../lib/components/ui/Icon.svelte';
  import PageToolbar from '../lib/components/layout/PageToolbar.svelte';
  import LogoLoader from '../lib/components/ui/LogoLoader.svelte';
  import ToolbarMenu from '../lib/components/layout/ToolbarMenu.svelte';

  interface WarehouseViewMenuItem {
    id: string;
    label: string;
    icon?: string;
    radio?: boolean;
    checked?: boolean;
    separator?: boolean;
    count?: number;
    onclick: () => void;
  }

  type WarehouseViewTabId = 'main' | 'contacts' | 'prices' | 'access' | 'units';

  let { id }: { id: number } = $props();

  const typeTitles: Record<WarehouseType, string> = {
    main: 'Основной',
    transit: 'Транзитный',
    returns: 'Возвраты',
    reserve: 'Резерв',
    defect: 'Брак'
  };

  const roleTitles: Record<number, string> = {
    90: 'Технический администратор',
    50: 'Администратор',
    10: 'Менеджер',
    5: 'Клиент'
  };

  let warehouse = $state<WarehouseCardData | null>(null);
  let users = $state<WarehouseUser[]>([]);
  let priceTypes = $state<PriceType[]>([]);
  let loading = $state(true);
  let error = $state('');

  let tab = $state<WarehouseViewTabId>('main');

  const selectedPriceTypes = $derived(
    priceTypes.filter((type) => (warehouse?.price_type_ids ?? []).includes(type.id))
  );

  // Разделы просмотра склада живут в меню шапки radio-пунктами.
  const viewTabs = $derived([
    { id: 'main' as const, label: 'Основное', icon: 'overview', count: undefined },
    { id: 'contacts' as const, label: 'Контакты', icon: 'user', count: undefined },
    ...(appSettings.pricesEnabled
      ? ([{ id: 'prices' as const, label: 'Цены', icon: 'price', count: undefined }] as const)
      : []),
    {
      id: 'access' as const,
      label: 'Доступ',
      icon: 'key',
      count: users.length > 0 ? users.length : undefined
    },
    {
      id: 'units' as const,
      label: 'Единицы измерения',
      icon: 'units',
      count: undefined
    }
  ]);

  const menuItems = $derived.by((): WarehouseViewMenuItem[] => {
    const noop = (): void => {};
    const menu: WarehouseViewMenuItem[] = [
      {
        id: 'back',
        label: 'Назад к управлению складами',
        icon: 'arrow-left',
        onclick: () => router.navigate('/stocks/warehouses')
      },
      { id: 'sep-nav', label: '', separator: true, onclick: noop }
    ];

    for (const entry of viewTabs) {
      menu.push({
        id: `tab-${entry.id}`,
        label: entry.label,
        icon: entry.icon,
        radio: true,
        checked: tab === entry.id,
        count: entry.count,
        onclick: () => (tab = entry.id)
      });
    }

    if (warehouse) {
      menu.push({ id: 'sep-actions', label: '', separator: true, onclick: noop });
      menu.push({
        id: 'edit',
        label: 'Редактировать склад',
        icon: 'edit',
        onclick: () => router.navigate(`/stocks/warehouses/${id}/edit`)
      });
    }

    return menu;
  });

  const currentTabItem = $derived(
    menuItems.find((item) => item.radio === true && item.checked === true)
  );
  const currentTabLabel = $derived(currentTabItem?.label ?? 'Основное');
  const currentTabIcon = $derived(currentTabItem?.icon ?? 'overview');

  $effect(() => {
    if (!viewTabs.some((entry) => entry.id === tab)) {
      tab = 'main';
    }
  });

  onMount(() => {
    void load();
  });

  async function load(): Promise<void> {
    loading = true;
    error = '';

    try {
      const data = await getWarehouse(id);
      warehouse = data.warehouse;
      users = (await listWarehouseUsers(id)).users;

      if (appSettings.pricesEnabled) {
        priceTypes = (await listPriceTypes().catch(() => ({ items: [] }))).items;
      }
    } catch (cause) {
      error = cause instanceof ApiError ? cause.message : 'Не удалось загрузить склад';
    } finally {
      loading = false;
    }
  }

  function typeTitle(value: WarehouseType): string {
    return typeTitles[value] ?? value;
  }

  function roleTitle(level: number): string {
    return roleTitles[level] ?? String(level);
  }
</script>

<section class="page">
  <PageToolbar
    title={warehouse?.name ?? 'Склад'}
    description={warehouse
      ? `${typeTitle(warehouse.type)} · ${warehouse.active ? 'Активен' : 'Скрыт от пользователей'}`
      : ''}
    actionsLabel="Разделы и действия склада"
  >
    {#snippet actions()}
      <div class="page-menu">
        <ToolbarMenu
          label="Разделы и действия склада"
          items={menuItems}
          triggerLabel={currentTabLabel}
          triggerIcon={currentTabIcon}
          menuAlign="end"
        />
      </div>
    {/snippet}
  </PageToolbar>

  {#if error}
    <div class="alert" role="alert">
      <span class="alert-icon"><Icon name="close-circle" size={16} /></span>
      <span>{error}</span>
    </div>
  {/if}

  {#if loading}
    <div class="center"><LogoLoader size={30} label="Загружаем данные…" /></div>
  {:else if warehouse}
    <div class="card">
      {#if tab === 'main'}
        <h2>Реквизиты</h2>
        <div class="grid">
          <div class="field">
            <span class="label">Название</span>
            <span class="value">{warehouse.name}</span>
          </div>
          <div class="field">
            <span class="label">Название в 1С</span>
            <span class="value">{warehouse.name_1c || '—'}</span>
          </div>
          <div class="field">
            <span class="label">Номер склада</span>
            <span class="value">{warehouse.stock_num}</span>
          </div>
          <div class="field">
            <span class="label">Порядок</span>
            <span class="value">{warehouse.sort}</span>
          </div>
        </div>

        <h2>Тип и назначение</h2>
        <div class="grid">
          <div class="field">
            <span class="label">Тип склада</span>
            <span class="value">{typeTitle(warehouse.type)}</span>
          </div>
          <div class="field">
            <span class="label">Ответственный (сотрудник)</span>
            <span class="value">{warehouse.responsible?.name || '— не назначен —'}</span>
          </div>
        </div>

        <h2>Флаги</h2>
        <div class="flags">
          {#if appSettings.requestsEnabled}
            <div class="flag">
              <span class="flag-label">Доступен для заявок и самовывоза</span>
              <span class="flag-value" class:on={warehouse.allow_orders}>
                {warehouse.allow_orders ? 'Да' : 'Нет'}
              </span>
            </div>
          {/if}
          {#if appSettings.reportsEnabled}
            <div class="flag">
              <span class="flag-label">Учитывать в отчётах</span>
              <span class="flag-value" class:on={warehouse.in_reports}>
                {warehouse.in_reports ? 'Да' : 'Нет'}
              </span>
            </div>
          {/if}
          <div class="flag">
            <span class="flag-label">Активен</span>
            <span class="flag-value" class:on={warehouse.active}>
              {warehouse.active ? 'Да' : 'Нет'}
            </span>
          </div>
        </div>

        {#if !warehouse.active}
          <p class="hint">
            Склад скрыт: его номенклатура не показывается пользователям, но импорт из 1С продолжается и
            остатки обновляются.
          </p>
        {/if}
      {:else if tab === 'contacts'}
        <h2>Размещение</h2>
        <div class="grid">
          <div class="field">
            <span class="label">Адрес</span>
            <span class="value">{warehouse.address || '—'}</span>
          </div>
        </div>

        <h2>Контакты</h2>
        <div class="grid">
          <div class="field">
            <span class="label">Контактное лицо (для связи)</span>
            <span class="value">{warehouse.contact_name || '—'}</span>
          </div>
          <div class="field">
            <span class="label">Телефон</span>
            <span class="value">{warehouse.phone || '—'}</span>
          </div>
          <div class="field">
            <span class="label">E-mail</span>
            <span class="value">{warehouse.email || '—'}</span>
          </div>
        </div>

        <h2>Комментарий</h2>
        <div class="field">
          <span class="value desc">{warehouse.note || '—'}</span>
        </div>
      {:else if tab === 'prices'}
        <h2>Типы цен склада</h2>
        {#if selectedPriceTypes.length === 0}
          <p class="hint">Типы цен не заданы.</p>
        {:else}
          <div class="tags">
            {#each selectedPriceTypes as priceType (priceType.id)}
              <span class="tag">{priceType.title}</span>
            {/each}
          </div>
        {/if}
      {:else}
        <div class="access-grid">
          <section class="access-block">
            <h2>Доступ по ролям</h2>
            {#if warehouse.levels.length === 0}
              <p class="hint">Роли не заданы.</p>
            {:else}
              <div class="tags">
                {#each warehouse.levels as level (level)}
                  <span class="tag">{roleTitle(level)}</span>
                {/each}
              </div>
            {/if}
          </section>

          <section class="access-block">
            <h2>Пользователи с доступом</h2>
            {#if users.length === 0}
              <div class="empty">Персональный доступ никому не выдан</div>
            {:else}
              <div class="users">
                {#each users as user (user.id)}
                  <div class="user">
                    <div class="who">
                      <strong>{user.full_name || user.login}</strong>
                      <span class="login">{user.login}</span>
                      {#if !user.active}<span class="tag">неактивен</span>{/if}
                    </div>
                  </div>
                {/each}
              </div>
            {/if}
          </section>
        </div>
      {/if}
    </div>
  {/if}
</section>

<style>
  .page {
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
    width: 100%;
    max-width: 1280px;
    margin-inline: auto;
  }

  .page-menu {
    display: inline-flex;
    min-width: 0;
  }

  @media (max-width: 480px) {
    .page-menu :global(.trigger-label) {
      display: none;
    }
  }

  .card {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
    padding: var(--space-4);
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
    background: var(--surface);
  }

  h2 {
    margin: 0;
    font-size: 16px;
    font-weight: 600;
    color: var(--text);
  }

  .access-grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(260px, 1fr));
    gap: var(--space-4);
  }

  .access-block {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
    min-width: 0;
    padding: var(--space-3) var(--space-4);
    border: 1px solid var(--border-secondary);
    border-radius: var(--radius-md);
    background: var(--fill-tertiary);
  }

  .access-block h2 {
    font-size: 15px;
  }

  .grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(240px, 1fr));
    gap: var(--space-3);
  }

  .field {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
    min-width: 0;
  }

  .label {
    font-size: 14px;
    color: var(--text-description);
  }

  .value {
    font-size: 14px;
    color: var(--text);
    overflow-wrap: anywhere;
  }

  .value.desc {
    white-space: pre-wrap;
    line-height: 1.5;
  }

  .flags {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(240px, 1fr));
    gap: var(--space-2);
  }

  .flag {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-2);
    padding: 8px 12px;
    border: 1px solid var(--border-secondary);
    border-radius: var(--radius-sm);
  }

  .flag-label {
    font-size: 14px;
    color: var(--text-description);
  }

  .flag-value {
    font-size: 14px;
    font-weight: 500;
    color: var(--text-description);
  }

  .flag-value.on {
    color: var(--success-text);
  }

  .tags {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-2);
  }

  .tag {
    padding: 0 7px;
    border: 1px solid var(--border);
    border-radius: 4px;
    background: var(--fill-tertiary);
    font-size: 12px;
    line-height: 20px;
    color: var(--text-description);
  }

  .users {
    display: flex;
    flex-direction: column;
  }

  .user {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-3);
    padding: 10px 0;
  }

  .user + .user {
    border-top: 1px solid var(--border-secondary);
  }

  .who {
    display: flex;
    align-items: baseline;
    gap: var(--space-2);
    min-width: 0;
  }

  .login {
    font-size: 13px;
    color: var(--text-description);
  }

  .hint {
    margin: 0;
    font-size: 13px;
    color: var(--text-description);
  }

  .empty {
    padding: var(--space-5);
    text-align: center;
    font-size: 14px;
    color: var(--text-description);
    border: 1px dashed var(--border-secondary);
    border-radius: var(--radius-md);
  }

  .alert {
    display: flex;
    align-items: flex-start;
    gap: var(--space-2);
    padding: 8px 12px;
    border: 1px solid var(--error-border);
    border-radius: var(--radius-md);
    background: var(--danger-bg);
    color: var(--text);
    font-size: 14px;
  }

  .alert-icon {
    display: inline-flex;
    flex: 0 0 auto;
    margin-top: 2px;
    color: var(--danger);
  }

  .center {
    display: grid;
    place-items: center;
    padding: var(--space-6);
  }
</style>
