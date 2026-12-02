<script lang="ts">
  import { onMount } from 'svelte';
  import { auth } from '../../lib/stores/auth.svelte';
  import { router } from '../../lib/router.svelte';
  import { settingsBadgeId } from '../../lib/dev/page-badges';
  import SettingsShell from '../../lib/components/settings/SettingsShell.svelte';
  import LegalDocumentsEditor from '../../lib/components/settings/LegalDocumentsEditor.svelte';

  const canManageSettings = $derived(auth.can('settings.manage'));

  const pageBadgeId = $derived(settingsBadgeId('docs'));

  let editor = $state<LegalDocumentsEditor>();
</script>

<SettingsShell
  title="Документы"
  description="Редактор юридических документов"
  actionsLabel="Действия"
>
  {#snippet children()}
    {#if !canManageSettings}
      <div class="card">
        <h2>Нет доступа</h2>
        <p class="hint">Для редактирования документов требуется право <code>settings.manage</code>.</p>
      </div>
    {:else}
      <LegalDocumentsEditor bind:this={editor} />
    {/if}
  {/snippet}
</SettingsShell>

<style>
  .hint {
    margin: 0;
    color: var(--text-description);
    font-size: 12px;
    line-height: 1.5;
  }
</style>