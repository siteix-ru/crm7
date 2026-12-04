<script lang="ts">
  import { ApiError } from '../../api/client';
  import { saveModules, type ModuleItem, type ModuleRole } from '../../api/admin';
  import Button from '../ui/Button.svelte';
  import Icon from '../ui/Icon.svelte';
  import Spinner from '../ui/Spinner.svelte';

  interface Props {
    module: ModuleItem;
    /** Полный список модулей — API сохраняет все модули одним запросом. */
    modules: ModuleItem[];
    roles: ModuleRole[];
    canManage: boolean;
    demo: boolean;
    onsaved: (modules: ModuleItem[]) => void;
  }

  let { module, modules, roles, canManage, demo, onsaved }: Props = $props();

  // Черновик копируется из входящего модуля при смене модуля или после сохранения.
  // Начальные значения берём через функции, чтобы не захватывать проп напрямую.
  let draft = $state<ModuleItem>(snapshot());
  let source = $state<string>(baseline());
  let busy = $state(false);
  let error = $state('');
  let notice = $state('');

  function snapshot(): ModuleItem {
    return copyOf(module);
  }

  function copyOf(value: ModuleItem): ModuleItem {
    return JSON.parse(JSON.stringify(value)) as ModuleItem;
  }

  function baseline(): string {
    return JSON.stringify(module);
  }

  function keyOf(value: ModuleItem): string {
    return JSON.stringify(value);
  }

  // Внешнее обновление (перезагрузка списка модулей) заменяет черновик —
  // но только если у нас нет несохранённых правок, иначе пользователь потеряет работу.
  $effect(() => {
    const nextKey = keyOf(module);

    if (nextKey === source) {
      return;
    }

    if (dirty) {
      return;
    }

    draft = snapshot();
    source = nextKey;
  });

  const dirty = $derived(keyOf(draft) !== source);

  const locked = $derived(!canManage || demo);
  const fieldsLocked = $derived(locked || !draft.enabled);

  const roleOptions = $derived(
    [...roles].sort((a, b) => a.level - b.level)
  );

  const settingsLockedTitle = $derived(
    demo
      ? 'В демо-режиме настройки доступны только для просмотра'
      : !canManage
        ? 'Изменять настройки модулей может только администратор'
        : 'Модуль отключён — настройки не применяются'
  );

  function setting(key: string): string | number | boolean | number[] | undefined {
    return draft.settings[key];
  }

  function setSetting(key: string, value: string | number | boolean | number[]): void {
    if (fieldsLocked) {
      return;
    }

    draft = { ...draft, settings: { ...draft.settings, [key]: value } };
    notice = '';
  }

  function hasRole(levels: number[], level: number): boolean {
    return levels.includes(level);
  }

  function toggleRole(levels: number[], level: number): number[] {
    return hasRole(levels, level)
      ? levels.filter((item) => item !== level)
      : [...levels, level].sort((a, b) => a - b);
  }

  function toggleGroupRole(groupCode: string, level: number): void {
    if (fieldsLocked) {
      return;
    }

    const groups = draft.groups.map((group) => {
      if (group.code !== groupCode) {
        return group;
      }

      return { ...group, levels: toggleRole(group.levels, level) };
    });
    const levels = [...new Set(groups.flatMap((group) => group.levels))].sort((a, b) => a - b);

    draft = { ...draft, groups, levels };
    notice = '';
  }

  function toggleModuleRole(level: number): void {
    if (locked) {
      return;
    }

    draft = { ...draft, levels: toggleRole(draft.levels, level) };
    notice = '';
  }

  function reset(): void {
    draft = snapshot();
    notice = '';
    error = '';
  }

  async function save(): Promise<void> {
    if (busy || locked) {
      return;
    }

    busy = true;
    error = '';
    notice = '';

    try {
      // POST /admin/modules пересчитывает права всех ролей, поэтому в запросе
      // должны присутствовать все модули. Заменяем только редактируемый черновик —
      // остальные модули отправляем как есть, иначе API вернёт 422.
      const payload = modules.some((item) => item.code === draft.code)
        ? modules.map((item) => (item.code === draft.code ? draft : item))
        : [...modules, draft];
      const data = await saveModules(payload);
      const saved = data.modules.find((item) => item.code === draft.code) ?? draft;

      draft = copyOf(saved);
      source = keyOf(saved);
      notice = 'Сохранено';
      onsaved(data.modules);
    } catch (cause) {
      error = cause instanceof ApiError ? cause.message : 'Не удалось сохранить модуль';
    } finally {
      busy = false;
    }
  }

  /** Параметры, которые показываем в карточке «Параметры». */
  const hasSettings = $derived(
    ['requests', 'stock_edit', 'chat', 'mail'].includes(draft.code)
  );

  const hasGroups = $derived(draft.groups.length > 0);
  const moduleLevelsDiffer = $derived(
    hasGroups &&
      (draft.levels.length > 0) &&
      JSON.stringify([...draft.levels].sort((a, b) => a - b)) !==
        JSON.stringify([...new Set(draft.groups.flatMap((group) => group.levels))].sort((a, b) => a - b))
  );
</script>

<div class="module-settings-root">
  {#if !draft.enabled}
    <div class="module-off-note" role="note">
      <Icon name="info" size={16} />
      <span>
        Модуль отключён. Доступ к разделу скрыт у всех ролей, а настройки ниже
        сохраняются, но не применяются.
      </span>
    </div>
  {/if}

  {#if error}
    <div class="alert" role="alert">{error}</div>
  {/if}

  {#if hasSettings}
    <section class="card" aria-labelledby="module-settings-heading">
      <div class="card-head">
        <h2 id="module-settings-heading">Параметры</h2>
        {#if !canManage && !demo}
          <span class="card-hint">{settingsLockedTitle}</span>
        {/if}
      </div>

      {#if draft.code === 'requests'}
        <label class="switch-field">
          <span class="switch-text">
            <span class="switch-title">Оформление заявок и черновиков</span>
            <span class="switch-desc">Показывает раздел «Заявки» и позволяет создавать черновики.</span>
          </span>
          <span class="switch">
            <input
              type="checkbox"
              checked={Boolean(setting('sales.enabled'))}
              disabled={fieldsLocked}
              aria-label="Оформление заявок и черновиков"
              onchange={(event) => setSetting('sales.enabled', event.currentTarget.checked)}
            />
            <span class="switch-track" aria-hidden="true"></span>
          </span>
        </label>

        <div class="field-grid">
          <label class="field">
            <span>SLA: срок реакции, часов</span>
            <input
              type="number"
              min="1"
              max="168"
              value={Number(setting('sla.reaction_hours') ?? 2)}
              disabled={fieldsLocked}
              oninput={(event) => setSetting('sla.reaction_hours', Number(event.currentTarget.value))}
            />
          </label>
          <label class="field">
            <span>SLA: срок решения, часов</span>
            <input
              type="number"
              min="1"
              max="720"
              value={Number(setting('sla.resolution_hours') ?? 24)}
              disabled={fieldsLocked}
              oninput={(event) => setSetting('sla.resolution_hours', Number(event.currentTarget.value))}
            />
          </label>
        </div>

        <div class="switch-list">
          <label class="switch-field compact">
            <span class="switch-text">
              <span class="switch-title">Уменьшать остатки складов при оформлении заявки</span>
            </span>
            <span class="switch">
              <input
                type="checkbox"
                checked={Boolean(setting('stock.reserve_enabled'))}
                disabled={fieldsLocked}
                aria-label="Уменьшать остатки складов при оформлении заявки"
                onchange={(event) => setSetting('stock.reserve_enabled', event.currentTarget.checked)}
              />
              <span class="switch-track" aria-hidden="true"></span>
            </span>
          </label>

          <label class="switch-field compact">
            <span class="switch-text">
              <span class="switch-title">Разрешать нулевой и отрицательный остаток</span>
            </span>
            <span class="switch">
              <input
                type="checkbox"
                checked={Boolean(setting('stock.allow_zero'))}
                disabled={fieldsLocked}
                aria-label="Разрешать нулевой и отрицательный остаток"
                onchange={(event) => setSetting('stock.allow_zero', event.currentTarget.checked)}
              />
              <span class="switch-track" aria-hidden="true"></span>
            </span>
          </label>

          <label class="switch-field compact">
            <span class="switch-text">
              <span class="switch-title">Учитывать партии по умолчанию</span>
            </span>
            <span class="switch">
              <input
                type="checkbox"
                checked={Boolean(setting('stock.track_lots_default'))}
                disabled={fieldsLocked}
                aria-label="Учитывать партии по умолчанию"
                onchange={(event) => setSetting('stock.track_lots_default', event.currentTarget.checked)}
              />
              <span class="switch-track" aria-hidden="true"></span>
            </span>
          </label>
        </div>
      {:else if draft.code === 'stock_edit'}
        <div class="field-grid">
          <label class="field">
            <span>Формат фото</span>
            <select
              value={String(setting('stocks.photo_ratio') ?? 'square')}
              disabled={fieldsLocked}
              onchange={(event) => setSetting('stocks.photo_ratio', event.currentTarget.value)}
            >
              <option value="dynamic">По фото</option>
              <option value="square">Квадрат 1:1</option>
              <option value="landscape">Горизонтальный 4:3</option>
              <option value="portrait">Вертикальный 3:4</option>
            </select>
          </label>
          <label class="field">
            <span>Несовпадение пропорций</span>
            <select
              value={String(setting('stocks.photo_fit') ?? 'contain')}
              disabled={fieldsLocked}
              onchange={(event) => setSetting('stocks.photo_fit', event.currentTarget.value)}
            >
              <option value="contain">Вписывать без обрезки</option>
              <option value="cover">Заполнять с обрезкой</option>
            </select>
          </label>
        </div>

        <div class="field-grid three">
          <label class="field">
            <span>Фото: превью, px</span>
            <input
              type="number"
              min="80"
              max="4000"
              value={Number(setting('stocks.photo_size_preview') ?? 160)}
              disabled={fieldsLocked}
              oninput={(event) => setSetting('stocks.photo_size_preview', Number(event.currentTarget.value))}
            />
          </label>
          <label class="field">
            <span>Фото: карточка, px</span>
            <input
              type="number"
              min="80"
              max="4000"
              value={Number(setting('stocks.photo_size_card') ?? 600)}
              disabled={fieldsLocked}
              oninput={(event) => setSetting('stocks.photo_size_card', Number(event.currentTarget.value))}
            />
          </label>
          <label class="field">
            <span>Фото: максимум, px</span>
            <input
              type="number"
              min="80"
              max="4000"
              value={Number(setting('stocks.photo_size_max') ?? 1600)}
              disabled={fieldsLocked}
              oninput={(event) => setSetting('stocks.photo_size_max', Number(event.currentTarget.value))}
            />
          </label>
        </div>
      {:else if draft.code === 'chat'}
        <label class="field narrow">
          <span>Окно правки сообщений и удаления вложений, минут</span>
          <input
            type="number"
            min="0"
            max="1440"
            value={Number(setting('chat.edit_window_minutes') ?? 15)}
            disabled={fieldsLocked}
            oninput={(event) => setSetting('chat.edit_window_minutes', Number(event.currentTarget.value))}
          />
        </label>
        <p class="hint">
          Свои текстовые сообщения можно изменить или удалить, вложения — удалить, пока не
          истекло окно. Значение 0 отключает редактирование и удаление.
        </p>
      {:else if draft.code === 'mail'}
        <div class="switch-list">
          <label class="switch-field compact">
            <span class="switch-text">
              <span class="switch-title">Разрешить экспорт на электронную почту</span>
            </span>
            <span class="switch">
              <input
                type="checkbox"
                checked={Boolean(setting('mail.export_enabled'))}
                disabled={fieldsLocked}
                aria-label="Разрешить экспорт на электронную почту"
                onchange={(event) => setSetting('mail.export_enabled', event.currentTarget.checked)}
              />
              <span class="switch-track" aria-hidden="true"></span>
            </span>
          </label>

          <label class="switch-field compact">
            <span class="switch-text">
              <span class="switch-title">SPF/DKIM/DMARC для домена настроены</span>
            </span>
            <span class="switch">
              <input
                type="checkbox"
                checked={Boolean(setting('mail.spf_checklist'))}
                disabled={fieldsLocked}
                aria-label="SPF/DKIM/DMARC для домена настроены"
                onchange={(event) => setSetting('mail.spf_checklist', event.currentTarget.checked)}
              />
              <span class="switch-track" aria-hidden="true"></span>
            </span>
          </label>
        </div>
      {/if}

      <div class="card-actions">
        {#if notice}<span class="save-state ok" role="status">{notice}</span>{/if}
        {#if dirty}<span class="save-state dirty">Есть несохранённые изменения</span>{/if}
        <div class="card-actions-buttons">
          {#if dirty}
            <Button variant="ghost" disabled={busy} onclick={reset}>Отменить</Button>
          {/if}
          <Button loading={busy} disabled={!dirty || locked} onclick={() => void save()}>
            Сохранить
          </Button>
        </div>
      </div>
    </section>
  {/if}

  {#if hasGroups}
    <section class="card" aria-labelledby="module-access-heading">
      <div class="card-head">
        <h2 id="module-access-heading">Доступ по ролям</h2>
        <span class="card-hint">Нажмите на роль, чтобы выдать или отозвать доступ.</span>
      </div>

      <div class="role-legend" aria-hidden="true">
        <span class="chip on">Включено</span>
        <span class="chip">Выключено</span>
      </div>

      {#if moduleLevelsDiffer}
        <div class="module-levels">
          <div class="module-levels-head">
            <span class="group-title">Модуль виден ролям</span>
            <p class="group-desc">
              Верхний уровень доступа: роль должна быть отмечена здесь и в нужной группе ниже.
            </p>
          </div>
          <div class="chip-row">
            {#each roleOptions as role (role.level)}
              <button
                type="button"
                class="chip"
                class:on={hasRole(draft.levels, role.level)}
                aria-pressed={hasRole(draft.levels, role.level)}
                disabled={locked}
                onclick={() => toggleModuleRole(role.level)}
              >
                {role.title}
              </button>
            {/each}
          </div>
        </div>
      {/if}

      {#if draft.code === 'stock_edit'}
        <div class="group">
          <div class="group-head">
            <div class="group-heading">
              <span class="group-title">Доступ к ценам</span>
              <p class="group-desc">Роли, которым показываются цены и доступны операции с ними.</p>
            </div>
          </div>
          <div class="chip-row">
            {#each roleOptions as role (role.level)}
              {@const levels = Array.isArray(setting('prices.levels'))
                ? (setting('prices.levels') as number[])
                : []}
              <button
                type="button"
                class="chip"
                class:on={hasRole(levels, role.level)}
                aria-pressed={hasRole(levels, role.level)}
                disabled={fieldsLocked}
                onclick={() =>
                  setSetting('prices.levels', toggleRole(levels, role.level))}
              >
                {role.title}
              </button>
            {/each}
          </div>
        </div>

        <div class="group">
          <div class="group-head">
            <div class="group-heading">
              <span class="group-title">Доступ к группам</span>
              <p class="group-desc">Роли, которым показываются группы и доступна фильтрация по ним.</p>
            </div>
          </div>
          <div class="chip-row">
            {#each roleOptions as role (role.level)}
              {@const levels = Array.isArray(setting('groups.levels'))
                ? (setting('groups.levels') as number[])
                : []}
              <button
                type="button"
                class="chip"
                class:on={hasRole(levels, role.level)}
                aria-pressed={hasRole(levels, role.level)}
                disabled={fieldsLocked}
                onclick={() =>
                  setSetting('groups.levels', toggleRole(levels, role.level))}
              >
                {role.title}
              </button>
            {/each}
          </div>
        </div>
      {/if}

      {#each draft.groups as group (group.code)}
        <div class="group">
          <div class="group-head">
            <div class="group-heading">
              <span class="group-title">{group.title}</span>
              {#if group.description}<p class="group-desc">{group.description}</p>{/if}
            </div>
          </div>
          <div class="chip-row">
            {#each roleOptions as role (role.level)}
              <button
                type="button"
                class="chip"
                class:on={hasRole(group.levels, role.level)}
                aria-pressed={hasRole(group.levels, role.level)}
                disabled={fieldsLocked}
                onclick={() => toggleGroupRole(group.code, role.level)}
              >
                {role.title}
              </button>
            {/each}
          </div>
        </div>
      {/each}

      <div class="card-actions">
        {#if notice}<span class="save-state ok" role="status">{notice}</span>{/if}
        {#if dirty}<span class="save-state dirty">Есть несохранённые изменения</span>{/if}
        <div class="card-actions-buttons">
          {#if dirty}
            <Button variant="ghost" disabled={busy} onclick={reset}>Отменить</Button>
          {/if}
          <Button loading={busy} disabled={!dirty || locked} onclick={() => void save()}>
            Сохранить
          </Button>
        </div>
      </div>
    </section>
  {/if}

  {#if !hasSettings && !hasGroups}
    <section class="card">
      <h2>Возможности модуля</h2>
      <p class="hint">У модуля нет отдельных настроек — доступ управляется переключателем в шапке.</p>
    </section>
  {/if}

  {#if busy && !hasSettings && !hasGroups}
    <div class="center"><Spinner size={24} /></div>
  {/if}
</div>

<style>
  .module-settings-root {
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
    min-width: 0;
  }

  .card {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
    padding: var(--space-5);
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
    box-shadow: var(--shadow-sm);
    min-width: 0;
  }

  .card-head {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    justify-content: space-between;
    gap: var(--space-2);
  }

  .card-head h2 {
    margin: 0;
    font-size: 16px;
    font-weight: 600;
    color: var(--text);
  }

  .card-hint {
    color: var(--muted);
    font-size: 12px;
  }

  .module-off-note {
    display: flex;
    align-items: flex-start;
    gap: var(--space-2);
    padding: 10px 12px;
    border-radius: var(--radius-sm);
    background: var(--warning-bg);
    color: var(--warning-text);
    font-size: 13px;
    line-height: 1.45;
  }

  .alert {
    padding: 10px 12px;
    border: 1px solid var(--error-border);
    border-radius: var(--radius-sm);
    background: var(--error-bg);
    color: var(--error-text);
    font-size: 13px;
  }

  .hint {
    margin: 0;
    color: var(--text-description);
    font-size: 12px;
    line-height: 1.5;
  }

  .field-grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 200px), 1fr));
    gap: var(--space-3);
  }

  .field-grid.three {
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 160px), 1fr));
  }

  .field {
    display: flex;
    flex-direction: column;
    gap: 4px;
    color: var(--text-description);
    font-size: 12px;
    min-width: 0;
  }

  .field.narrow {
    max-width: 360px;
  }

  .field input,
  .field select {
    width: 100%;
    height: 34px;
    padding: 0 10px;
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    background: var(--surface);
    color: var(--text);
    font: inherit;
    font-size: 13px;
    box-sizing: border-box;
  }

  .field input:focus,
  .field select:focus {
    border-color: var(--primary);
    box-shadow: 0 0 0 2px var(--focus-ring);
    outline: none;
  }

  .field input:disabled,
  .field select:disabled {
    background: var(--fill-tertiary);
    color: var(--text-description);
    cursor: not-allowed;
  }

  /* Переключатель-строка: текст слева, тумблер справа. */
  .switch-list {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
  }

  .switch-field {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-3);
    padding: 10px 12px;
    border: 1px solid var(--border-secondary);
    border-radius: var(--radius-sm);
    background: var(--fill-tertiary);
    cursor: pointer;
  }

  .switch-field.compact {
    padding: 8px 12px;
  }

  .switch-text {
    display: flex;
    flex-direction: column;
    gap: 2px;
    min-width: 0;
  }

  .switch-title {
    color: var(--text);
    font-size: 13px;
  }

  .switch-desc {
    color: var(--text-description);
    font-size: 12px;
    line-height: 1.4;
  }

  .switch {
    position: relative;
    flex: 0 0 40px;
    width: 40px;
    height: 22px;
  }

  .switch input {
    position: absolute;
    inset: 0;
    z-index: 1;
    margin: 0;
    opacity: 0;
    cursor: pointer;
  }

  .switch-track {
    position: absolute;
    inset: 0;
    border-radius: 999px;
    background: var(--border);
    transition: background 0.15s ease;
  }

  .switch-track::after {
    content: '';
    position: absolute;
    top: 3px;
    left: 3px;
    width: 16px;
    height: 16px;
    border-radius: 50%;
    background: #fff;
    box-shadow: 0 1px 3px rgba(0, 0, 0, 0.2);
    transition: transform 0.15s ease;
  }

  .switch input:checked + .switch-track {
    background: var(--primary);
  }

  .switch input:checked + .switch-track::after {
    transform: translateX(18px);
  }

  .switch input:focus-visible + .switch-track {
    outline: 2px solid var(--primary);
    outline-offset: 2px;
  }

  .switch input:disabled {
    cursor: not-allowed;
  }

  .switch input:disabled + .switch-track {
    opacity: 0.55;
  }

  /* Группы доступа и чипсы ролей. */
  .group {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    padding: var(--space-3);
    border: 1px solid var(--border-secondary);
    border-radius: var(--radius-sm);
    background: var(--fill-tertiary);
  }

  .group-head {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: var(--space-2);
  }

  .group-heading {
    display: flex;
    flex-direction: column;
    gap: 3px;
    min-width: 0;
  }

  .group-title {
    color: var(--text);
    font-size: 13px;
    font-weight: 600;
  }

  .group-desc {
    margin: 0;
    max-width: 80ch;
    color: var(--text-description);
    font-size: 13px;
    line-height: 1.5;
  }

  .chip-row {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-2);
  }

  .chip {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    min-height: 30px;
    padding: 4px 12px;
    border: 1px solid var(--border);
    border-radius: 999px;
    background: var(--surface);
    color: var(--muted);
    font: inherit;
    font-size: 13px;
    cursor: pointer;
    transition: color 0.12s ease, border-color 0.12s ease, background 0.12s ease;
  }

  .chip:hover:not(:disabled) {
    border-color: var(--primary-border);
    color: var(--primary);
  }

  .chip.on {
    border-color: var(--primary-border);
    background: var(--primary-bg);
    color: var(--primary);
    font-weight: 600;
  }

  .chip:focus-visible {
    outline: 2px solid var(--primary);
    outline-offset: 2px;
  }

  .chip:disabled {
    opacity: 0.55;
    cursor: not-allowed;
  }

  .role-legend {
    display: flex;
    gap: var(--space-2);
  }

  .role-legend .chip {
    cursor: default;
    pointer-events: none;
    font-size: 12px;
    min-height: 24px;
    padding: 2px 10px;
  }

  .module-levels {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    padding: var(--space-3);
    border: 1px solid var(--primary-border);
    border-radius: var(--radius-sm);
    background: var(--primary-bg);
  }

  .module-levels-head {
    display: flex;
    flex-direction: column;
    gap: 3px;
  }

  .card-actions {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-2);
    padding-top: var(--space-2);
    border-top: 1px solid var(--border-secondary);
  }

  .card-actions-buttons {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    margin-left: auto;
  }

  .save-state {
    font-size: 12px;
    color: var(--muted);
  }

  .save-state.dirty {
    color: var(--warning-text);
  }

  .save-state.ok {
    color: var(--success-text);
  }

  .center {
    display: grid;
    place-items: center;
    padding: var(--space-5);
  }

  @media (max-width: 720px) {
    .card {
      padding: var(--space-4);
    }

    .switch-field {
      align-items: flex-start;
    }
  }
</style>
