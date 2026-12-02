<script lang="ts">
  import { onMount } from 'svelte';
  import { router } from '../../lib/router.svelte';
  import { auth } from '../../lib/stores/auth.svelte';
  import { appSettings } from '../../lib/stores/app-settings.svelte';

  // Рдирект на первый доступный раздел настроек
  onMount(() => {
    const firstRoute = getFirstVisibleRoute();
    if (firstRoute) {
      router.navigate(firstRoute, true);
    }
  });

  function getFirstVisibleRoute(): string | null {
    // Порядок приоритета соответствует NavigationRegistry
    if (auth.can('roles.manage')) {
      return '#/settings/modules';
    }
    if (appSettings.mailEnabled && (auth.can('mail.manage') || auth.can('mail.send'))) {
      return '#/settings/mail';
    }
    if (auth.can('messengers.manage')) {
      return '#/settings/messengers';
    }
    if (auth.can('settings.manage')) {
      return '#/settings/docs';
    }
    if (auth.can('roles.manage')) {
      return '#/settings/database';
    }
    if (auth.can('roles.manage')) {
      return '#/settings/updates';
    }
    return null;
  }
</script>

<div class="center">
  <p>Перенаправление на настройки…</p>
</div>

<style>
  .center {
    display: grid;
    place-items: center;
    min-height: 200px;
  }
</style>