<script lang="ts">
  import { onMount } from 'svelte';
  import { router } from '../../lib/router.svelte';
  import { firstVisibleRoute, hasAnySettingsSection } from '../../lib/settings/sections';

  let message = $state('Перенаправление на настройки…');

  onMount(() => {
    // Легаси-ссылка на бывший таб «Общие» ведёт на отдельную страницу организации.
    if (router.current.path === '/settings/general') {
      router.navigate('/organization', true);
      return;
    }

    if (!hasAnySettingsSection()) {
      message = 'Для вашей роли нет доступных разделов настроек.';
      return;
    }

    router.navigate(firstVisibleRoute(), true);
  });
</script>

<div class="center">
  <p>{message}</p>
</div>

<style>
  .center {
    display: grid;
    place-items: center;
    min-height: 200px;
  }
</style>
