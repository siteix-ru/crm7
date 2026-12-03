<script lang="ts">
  import { onDestroy, onMount, tick } from 'svelte';
  import { ApiError } from '../lib/api/client';
  import {
    deleteChatAttachment,
    deleteChatMessage,
    editChatMessage,
    listMessages,
    listThreads,
    markThreadRead,
    quickReplies,
    sendMessage,
    startThread,
    uploadChatAttachment
  } from '../lib/api/chat';
  import { listClients, listManagers } from '../lib/api/requests';
  import { apiDownload, downloadFromApi } from '../lib/api/client';
  import type { ChatMessage, ChatThread, ClientItem, ManagerItem } from '../lib/api/types';
  import { router } from '../lib/router.svelte';
  import { withReturnTo } from '../lib/navigation-context';
  import { compressImage } from '../lib/images/compress';
  import { auth } from '../lib/stores/auth.svelte';
  import { appSettings } from '../lib/stores/app-settings.svelte';
  import Button from '../lib/components/ui/Button.svelte';
  import Modal from '../lib/components/ui/Modal.svelte';
  import Icon from '../lib/components/ui/Icon.svelte';
  import Spinner from '../lib/components/ui/Spinner.svelte';
  import LogoLoader from '../lib/components/ui/LogoLoader.svelte';
  import PageToolbar from '../lib/components/layout/PageToolbar.svelte';
  import ToolbarMenu from '../lib/components/layout/ToolbarMenu.svelte';
  import { formatDate, formatDateTime, formatRelative, formatSize } from '../lib/format';

  const POLL_TIMEOUT_MS = 30000;

  let threads = $state<ChatThread[]>([]);
  let messages = $state<ChatMessage[]>([]);
  let replies = $state<{ id: number; body: string }[]>([]);
  let activeId = $state<number | null>(null);
  let body = $state('');
  let loading = $state(true);
  let sending = $state(false);
  let error = $state('');
  let chatAnnouncement = $state('');
  let showList = $state(true);
  let scroller: HTMLDivElement | null = $state(null);
  let composerEl: HTMLTextAreaElement | null = $state(null);
  let headingEl: HTMLHeadingElement | null = $state(null);
  let pendingFiles = $state<File[]>([]);
  const DRAFTS_KEY = 'crm.chat.drafts';
  const QUERY_KEY = 'crm.chat.query';

  function readStoredDrafts(): Record<number, { body: string; files: File[] }> {
    try {
      const raw = sessionStorage.getItem(DRAFTS_KEY);

      if (!raw) {
        return {};
      }

      const parsed = JSON.parse(raw) as Record<string, unknown>;
      const result: Record<number, { body: string; files: File[] }> = {};

      for (const [key, value] of Object.entries(parsed)) {
        const id = Number(key);
        const text =
          typeof value === 'string' ? value : (value as { body?: unknown } | null)?.body;

        if (Number.isInteger(id) && id > 0 && typeof text === 'string' && text !== '') {
          result[id] = { body: text, files: [] };
        }
      }

      return result;
    } catch {
      return {};
    }
  }

  function readStoredQuery(): string {
    try {
      return sessionStorage.getItem(QUERY_KEY) ?? '';
    } catch {
      return '';
    }
  }

  let drafts = $state<Record<number, { body: string; files: File[] }>>(readStoredDrafts());
  let attachmentPreviews = $state<Record<number, string>>({});
  const previewUrls: string[] = [];
  const previewPending = new Set<number>();
  const previewFailed = new Set<number>();
  let destroyed = false;
  let fileInput: HTMLInputElement | null = $state(null);
  let editingId = $state<number | null>(null);
  let editBody = $state('');
  let editBusy = $state(false);
  let confirm = $state<{ kind: 'message' | 'attachment'; id: number; name?: string } | null>(null);
  let confirmBusy = $state(false);
  let pickerOpen = $state(false);
  let pickerQuery = $state('');
  let pickerClients = $state<ClientItem[]>([]);
  let pickerStaff = $state<ManagerItem[]>([]);
  let pickerBusy = $state(false);
  let pickerError = $state('');
  let pickerTab = $state<'clients' | 'staff'>('clients');
  let pickerSelected = $state<{ kind: 'client' | 'staff'; id: number; name: string } | null>(null);
  let threadQuery = $state(readStoredQuery());
  // Загруженные, но ещё не привязанные к сообщению вложения — переиспользуем при ретрае.
  let uploadedFiles = $state<Record<number, { file: File; id: number }[]>>({});

  const isStaff = $derived(auth.level >= 10);
  const active = $derived(threads.find((thread) => thread.id === activeId) ?? null);
  const canPost = $derived(active?.can_post ?? false);
  const headerSubtitle = $derived.by(() => {
    if (active === null) {
      return '';
    }

    if (isStaff && active.manager?.name && active.manager.name !== threadTitle(active)) {
      return `Менеджер: ${active.manager.name}`;
    }

    if (active.last_message_at) {
      return `Активность: ${shortWhen(active.last_message_at)}`;
    }

    return active.kind === 'client' ? 'Клиент' : 'Коллега';
  });
  const currentFullRoute = $derived(
    `${router.current.path}${router.current.query.toString() ? `?${router.current.query.toString()}` : ''}`
  );
  const filteredThreads = $derived.by(() => {
    const needle = threadQuery.trim().toLowerCase();
    const items =
      needle === ''
        ? threads
        : threads.filter((thread) => threadTitle(thread).toLowerCase().includes(needle));

    // Непрочитанные сверху; внутри групп сохраняем порядок API (по времени последнего сообщения).
    return [...items].sort(
      (a, b) => Number(b.unread > 0) - Number(a.unread > 0)
    );
  });

  function initials(name: string): string {
    return name
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((part) => part[0]?.toUpperCase() ?? '')
      .join('');
  }

  function dateKey(value: string): string {
    return new Date(value.replace(' ', 'T')).toDateString();
  }

  function sameDay(previous: ChatMessage | undefined, current: ChatMessage): boolean {
    return !!previous && dateKey(previous.created_at) === dateKey(current.created_at);
  }

  function sameAuthor(previous: ChatMessage | undefined, current: ChatMessage): boolean {
    return (
      !!previous &&
      previous.user.id === current.user.id &&
      previous.is_mine === current.is_mine &&
      sameDay(previous, current)
    );
  }

  function shortWhen(value: string): string {
    const text = formatRelative(value);
    const comma = text.indexOf(',');

    if (comma === -1) {
      return text;
    }

    const parts = text.slice(0, comma).trim().split('.');
    return parts.length === 3 ? `${parts[0]}.${parts[1]}` : text;
  }

  function dayLabel(value: string): string {
    const key = dateKey(value);

    if (key === new Date().toDateString()) {
      return 'Сегодня';
    }

    const yesterday = new Date();
    yesterday.setDate(yesterday.getDate() - 1);

    if (key === yesterday.toDateString()) {
      return 'Вчера';
    }

    return formatDate(value);
  }

  function attachmentKind(mime: string, name: string): string {
    if (mime.startsWith('image/')) {
      return 'Изображение';
    }
    if (mime === 'application/pdf') {
      return 'PDF';
    }
    if (/\.(xls|xlsx|csv)$/i.test(name)) {
      return 'Таблица';
    }
    if (/\.(doc|docx|rtf|txt)$/i.test(name)) {
      return 'Документ';
    }
    if (/\.(zip|rar|7z)$/i.test(name)) {
      return 'Архив';
    }
    return 'Файл';
  }

  let timers: ReturnType<typeof setInterval>[] = [];
  let openSeq = 0;
  let threadsSeq = 0;
  let pollActiveBusy = false;
  let pollThreadsBusy = false;
  let pollThreadsPending = false;
  let activePollSeq = 0;
  let pollTick = 0;
  let pollWatchdogs: ReturnType<typeof setTimeout>[] = [];

  onMount(() => {
    void init();

    timers.push(setInterval(() => void pollActive(), 5000));
    timers.push(setInterval(() => void pollThreads(), 15000));

    return () => {
      timers.forEach((timer) => clearInterval(timer));
      timers = [];
    };
  });

  onDestroy(() => {
    destroyed = true;
    pollThreadsPending = false;
    timers.forEach((timer) => clearInterval(timer));
    clearTimeout(pickerTimer);
    clearTimeout(draftTimer);
    pollWatchdogs.forEach((timer) => clearTimeout(timer));
    saveDraft();
    saveStoredDrafts();
    previewUrls.forEach((url) => URL.revokeObjectURL(url));
  });

  function syncPreviewUrls(): void {
    const present = new Set(messages.flatMap((message) => message.attachments.map((a) => a.id)));

    for (const [id, url] of Object.entries(attachmentPreviews)) {
      if (!present.has(Number(id))) {
        URL.revokeObjectURL(url);
        delete attachmentPreviews[Number(id)];
      }
    }
  }

  async function loadAttachmentPreviews(): Promise<void> {
    if (destroyed) {
      return;
    }

    const images = messages
      .flatMap((message) => message.attachments)
      .filter(
        (attachment) =>
          attachment.mime.startsWith('image/') &&
          attachmentPreviews[attachment.id] === undefined &&
          !previewPending.has(attachment.id) &&
          !previewFailed.has(attachment.id)
      );

    if (images.length === 0) {
      return;
    }

    images.forEach((attachment) => previewPending.add(attachment.id));

    await Promise.all(
      images.map(async (attachment) => {
        try {
          const { blob } = await apiDownload(`/chat/attachments/${attachment.id}`);
          const url = URL.createObjectURL(blob);

          const stillPresent = messages.some((message) =>
            message.attachments.some((item) => item.id === attachment.id)
          );

          if (destroyed || !stillPresent) {
            URL.revokeObjectURL(url);
            return;
          }

          previewUrls.push(url);
          attachmentPreviews[attachment.id] = url;
        } catch {
          // Превью необязательно — файл остаётся доступным через скачивание.
          previewFailed.add(attachment.id);
        } finally {
          previewPending.delete(attachment.id);
        }
      })
    );
  }

  async function init(): Promise<void> {
    loading = true;
    error = '';

    try {
      const data = await listThreads();

      if (destroyed) {
        return;
      }

      threads = data.items;

      const requested = Number(router.current.query.get('thread') ?? 0);
      const target = requested > 0 && threads.some((thread) => thread.id === requested) ? requested : null;

      if (target !== null) {
        await open(target);
      } else if (threads.length > 0 && !isStaff) {
        await open(threads[0].id);
      }

      if (isStaff && !destroyed) {
        replies = (await quickReplies()).items;
      }
    } catch (cause) {
      error = cause instanceof ApiError ? cause.message : 'Не удалось загрузить чат';
    } finally {
      loading = false;
    }
  }

  function mergeMessages(current: ChatMessage[], incoming: ChatMessage[]): ChatMessage[] {
    if (incoming.length === 0) {
      return current;
    }

    const known = new Set(current.map((message) => message.id));

    return [...current, ...incoming.filter((message) => !known.has(message.id))];
  }

  function lastMessageId(): number {
    return messages.length > 0 ? messages[messages.length - 1].id : 0;
  }

  function saveDraft(): void {
    if (activeId !== null) {
      drafts[activeId] = { body, files: pendingFiles };
    }
  }

  function saveStoredDrafts(): void {
    try {
      const payload: Record<string, string> = {};

      for (const [id, draft] of Object.entries(drafts)) {
        if (draft.body !== '') {
          payload[id] = draft.body;
        }
      }

      sessionStorage.setItem(DRAFTS_KEY, JSON.stringify(payload));
    } catch {
      // Приватный режим или лимит хранилища — черновик остаётся в памяти.
    }
  }

  let draftTimer: ReturnType<typeof setTimeout> | undefined;

  function scheduleDraftSave(): void {
    clearTimeout(draftTimer);
    draftTimer = setTimeout(() => {
      saveDraft();
      saveStoredDrafts();
    }, 250);
  }

  function persistQuery(): void {
    try {
      if (threadQuery.trim() === '') {
        sessionStorage.removeItem(QUERY_KEY);
      } else {
        sessionStorage.setItem(QUERY_KEY, threadQuery);
      }
    } catch {
      // Без сохранения поиска страница продолжает работать.
    }
  }

  function restoreDraft(id: number): void {
    const draft = drafts[id] ?? { body: '', files: [] };
    body = draft.body;
    pendingFiles = draft.files;
  }

  function syncThreadParam(id: number | null, replace = false): void {
    const params = new URLSearchParams(router.current.query);

    if (id === null) {
      params.delete('thread');
    } else {
      params.set('thread', String(id));
    }

    const next = `${router.current.path}${params.toString() ? `?${params.toString()}` : ''}`;

    if (next !== currentFullRoute) {
      // Открытие диалога оставляет запись в истории — браузерная «назад» возвращает к списку.
      router.navigate(next, replace);
    }
  }

  async function open(id: number): Promise<void> {
    const seq = ++openSeq;

    if (id !== activeId) {
      saveDraft();
      activeId = id;
      restoreDraft(id);
    }
    showList = false;
    syncThreadParam(id);
    lastQueryThread = id;
    error = '';

    try {
      const loaded = (await listMessages(id)).items;

      if (seq !== openSeq || activeId !== id || destroyed) {
        return;
      }

      const hadUnread = threads.some((thread) => thread.id === id && thread.unread > 0);

      messages = loaded;
      void loadAttachmentPreviews();
      await markThreadRead(id, lastMessageId());

      if (destroyed) {
        return;
      }

      threads = threads.map((thread) => (thread.id === id ? { ...thread, unread: 0 } : thread));

      if (hadUnread) {
        refreshUnread();
      }
      await scrollDown();

      if (destroyed) {
        return;
      }

      // Фокус на заголовке, а не на поле: на телефоне не поднимаем клавиатуру.
      headingEl?.focus();
      const opened = threads.find((thread) => thread.id === id);

      if (opened) {
        announceChat(`Диалог с ${threadTitle(opened)}`);
      }
      requestAnimationFrame(() => autoGrowComposer(composerEl));
    } catch (cause) {
      error = cause instanceof ApiError ? cause.message : 'Не удалось открыть диалог';
    }
  }

  let lastQueryThread = 0;

  $effect(() => {
    const requested = Number(router.current.query.get('thread') ?? 0);

    if (requested === 0 && lastQueryThread > 0) {
      lastQueryThread = 0;
      showList = true;
      return;
    }

    if (requested > 0 && requested !== lastQueryThread) {
      lastQueryThread = requested;

      // Возврат браузерной «назад» к ?thread= после кнопки «К списку» должен снова открыть беседу.
      if (
        threads.some((thread) => thread.id === requested) &&
        (requested !== activeId || showList)
      ) {
        void open(requested);
      }
    }
  });

  async function pollActive(): Promise<void> {
    if (activeId === null || document.hidden || pollActiveBusy || destroyed) {
      return;
    }

    pollActiveBusy = true;
    const seq = ++activePollSeq;
    const threadId = activeId;
    const lastId = lastMessageId();
    // Зависший сетевой запрос не должен навсегда остановить опрос.
    const watchdog = setTimeout(() => {
      pollActiveBusy = false;
    }, POLL_TIMEOUT_MS);
    pollWatchdogs.push(watchdog);

    try {
      // Раз в минуту обновляем всю историю: иначе флаги can_edit/can_delete
      // залипают после истечения окна (инкрементальный опрос возвращает только новые).
      pollTick += 1;
      const refreshFlags = pollTick % 12 === 0;
      const fresh = (await listMessages(threadId, refreshFlags ? 0 : lastId)).items;

      if (seq !== activePollSeq || activeId !== threadId || destroyed) {
        return;
      }

      const known = new Set(messages.map((message) => message.id));
      const added = fresh.filter((message) => !known.has(message.id));

      if (refreshFlags) {
        // Обновляем флаги и текст уже показанных сообщений, не выбрасывая старые:
        // API возвращает только последние 200, полная замена теряла бы историю.
        const byId = new Map(fresh.map((message) => [message.id, message]));

        messages = messages.map((message) => {
          const updated = byId.get(message.id);

          return updated
            ? {
                ...message,
                body: updated.body,
                edited_at: updated.edited_at,
                can_edit: updated.can_edit,
                can_delete: updated.can_delete,
                attachments: updated.attachments
              }
            : message;
        });
      }

      if (added.length > 0) {
        messages = mergeMessages(messages, added);
      } else if (messages.length === 0 && fresh.length > 0) {
        messages = fresh;
      }

      // Только обновление флагов — не трогаем прочитанное и позицию прокрутки.
      if (added.length === 0) {
        if (refreshFlags) {
          syncPreviewUrls();
        }

        return;
      }

      void loadAttachmentPreviews();
      await markThreadRead(threadId, lastMessageId());

      if (destroyed) {
        return;
      }

      // Новые сообщения в открытом диалоге всегда обновляют глобальный бейдж.
      threads = threads.map((thread) => (thread.id === threadId ? { ...thread, unread: 0 } : thread));
      refreshUnread();

      await scrollDown();
    } catch {
      // некритично: повторим на следующем тике
    } finally {
      clearTimeout(watchdog);
      pollWatchdogs = pollWatchdogs.filter((timer) => timer !== watchdog);

      if (seq === activePollSeq) {
        pollActiveBusy = false;
      }
    }
  }

  async function pollThreads(force = false): Promise<void> {
    if (destroyed || document.hidden) {
      return;
    }

    if (pollThreadsBusy) {
      // Ручное «Обновить» не теряется, если совпало с фоновым опросом.
      pollThreadsPending = pollThreadsPending || force;
      return;
    }

    pollThreadsBusy = true;
    const seq = ++threadsSeq;
    const watchdog = setTimeout(() => {
      pollThreadsBusy = false;
    }, POLL_TIMEOUT_MS);
    pollWatchdogs.push(watchdog);

    try {
      const data = await listThreads();

      if (seq !== threadsSeq) {
        return;
      }

      // Устаревший ответ не должен вернуть непрочитанные открытому диалогу —
      // локальное состояние после markThreadRead остаётся источником истины.
      const localUnread = threads.find((thread) => thread.id === activeId)?.unread ?? 0;
      threads = data.items.map((thread) =>
        thread.id === activeId ? { ...thread, unread: localUnread } : thread
      );
    } catch {
      // некритично
    } finally {
      clearTimeout(watchdog);
      pollWatchdogs = pollWatchdogs.filter((timer) => timer !== watchdog);

      if (seq === threadsSeq) {
        pollThreadsBusy = false;
      }

      if (pollThreadsPending && seq === threadsSeq && !destroyed) {
        if (!document.hidden) {
          pollThreadsPending = false;
          void pollThreads();
        }
        // Если вкладка скрыта, флаг останется и будет обработан следующим фоновым опросом.
      }
    }
  }

  async function send(): Promise<void> {
    const text = body.trim();

    if ((text === '' && pendingFiles.length === 0) || activeId === null) {
      return;
    }

    if (!canPost || sending) {
      return;
    }

    // Захватываем диалог до загрузки файлов — пока идёт запрос активный может смениться.
    const threadId = activeId;
    const filesToSend = pendingFiles;
    sending = true;
    error = '';

    try {
      const attachmentIds: number[] = [];
      const cache = uploadedFiles[threadId] ?? [];

      for (const file of filesToSend) {
        if (destroyed) {
          return;
        }

        const key = `${file.name}|${file.size}|${file.lastModified}`;
        const cached = cache.find(
          (item) => `${item.file.name}|${item.file.size}|${item.file.lastModified}` === key
        );

        if (cached) {
          attachmentIds.push(cached.id);
          continue;
        }

        const uploaded = await uploadChatAttachment(threadId, file);
        attachmentIds.push(uploaded.id);
        cache.push({ file, id: uploaded.id });
        // Фиксируем сразу: если следующий файл не загрузится, ретрай не создаст сироту.
        uploadedFiles[threadId] = cache;
      }

      if (destroyed) {
        return;
      }

      await sendMessage(threadId, text, attachmentIds);

      if (destroyed) {
        return;
      }

      // Вложения привязаны к сообщению — повторная загрузка больше не нужна.
      delete uploadedFiles[threadId];
      drafts[threadId] = { body: '', files: [] };
      saveStoredDrafts();
      if (activeId === threadId) {
        body = '';
        pendingFiles = [];
      }

      if (fileInput) {
        fileInput.value = '';
      }

      const fresh = (await listMessages(threadId, lastMessageId())).items;

      if (destroyed) {
        return;
      }

      if (activeId === threadId) {
        messages = mergeMessages(messages, fresh);
        void loadAttachmentPreviews();
      }

      await scrollDown();

      if (destroyed) {
        return;
      }

      composerEl?.focus();
      announceChat('Сообщение отправлено');
      requestAnimationFrame(() => autoGrowComposer(composerEl));
    } catch (cause) {
      error = cause instanceof ApiError ? cause.message : 'Не удалось отправить сообщение';
    } finally {
      sending = false;
    }
  }

  const MAX_ATTACHMENT_SIZE = 10 * 1024 * 1024;
  const MAX_PENDING_FILES = 10;
  const ALLOWED_ATTACHMENT = /\.(jpe?g|png|webp|pdf|xls|xlsx|doc|docx|txt|zip|rar)$/i;

  async function onFilesChange(event: Event): Promise<void> {
    const input = event.target as HTMLInputElement;
    const files = input.files ? Array.from(input.files) : [];

    if (files.length === 0) {
      return;
    }

    const rejected: string[] = [];
    const accepted: File[] = [];

    for (const file of files) {
      if (!ALLOWED_ATTACHMENT.test(file.name)) {
        rejected.push(`${file.name}: неподдерживаемый тип`);
      } else if (file.size > MAX_ATTACHMENT_SIZE) {
        rejected.push(`${file.name}: больше 10 МБ`);
      } else {
        accepted.push(file);
      }
    }

    if (pendingFiles.length + accepted.length > MAX_PENDING_FILES) {
      rejected.push(`не больше ${MAX_PENDING_FILES} файлов за раз`);
      accepted.splice(MAX_PENDING_FILES - pendingFiles.length);
    }

    error = rejected.join('; ');

    if (accepted.length === 0) {
      input.value = '';
      return;
    }

    const prepared = await Promise.all(accepted.map((file) => compressImage(file, { maxSize: 1600 })));

    if (destroyed) {
      return;
    }

    pendingFiles = [...pendingFiles, ...prepared];
    input.value = '';
  }

  function removePending(index: number): void {
    const removed = pendingFiles[index];
    pendingFiles = pendingFiles.filter((_, i) => i !== index);

    if (removed && activeId !== null) {
      const key = `${removed.name}|${removed.size}|${removed.lastModified}`;
      uploadedFiles[activeId] = (uploadedFiles[activeId] ?? []).filter(
        (item) => `${item.file.name}|${item.file.size}|${item.file.lastModified}` !== key
      );
    }

    if (fileInput) {
      fileInput.value = '';
    }
  }

  async function downloadAttachment(id: number, name: string): Promise<void> {
    try {
      await downloadFromApi(`/chat/attachments/${id}`, name);
    } catch (cause) {
      error = cause instanceof ApiError ? cause.message : 'Не удалось скачать файл';
    }
  }

  async function startEdit(message: ChatMessage): Promise<void> {
    editingId = message.id;
    editBody = message.body;
    error = '';
    announceChat('Редактирование сообщения');
    await tick();

    if (destroyed) {
      return;
    }

    document.querySelector<HTMLTextAreaElement>('.message-edit textarea')?.focus();
  }

  async function focusMessageEditButton(id: number): Promise<void> {
    await tick();

    if (destroyed) {
      return;
    }

    document
      .querySelector<HTMLButtonElement>(`.message[data-id="${id}"] .msg-action`)
      ?.focus();
  }

  async function cancelEdit(): Promise<void> {
    const id = editingId;
    editingId = null;
    editBody = '';

    if (id !== null) {
      await focusMessageEditButton(id);
    }
  }

  async function saveEdit(): Promise<void> {
    if (editingId === null || editBusy) {
      return;
    }

    const text = editBody.trim();

    if (text === '') {
      return;
    }

    const id = editingId;
    editBusy = true;
    error = '';

    try {
      const updated = await editChatMessage(id, text);

      if (destroyed) {
        return;
      }

      messages = messages.map((message) =>
        message.id === id
          ? { ...message, body: updated.body, edited_at: updated.edited_at }
          : message
      );
      editingId = null;
      editBody = '';
      announceChat(`Сообщение изменено: ${updated.body.slice(0, 100)}`);
      void focusMessageEditButton(id);
    } catch (cause) {
      if (cause instanceof ApiError && cause.code === 'edit_window_expired') {
        messages = messages.map((message) =>
          message.id === id ? { ...message, can_edit: false, can_delete: false } : message
        );
        editingId = null;
        announceChat(cause.message);
        void focusMessageEditButton(id);
      }

      error = cause instanceof ApiError ? cause.message : 'Не удалось изменить сообщение';
    } finally {
      editBusy = false;
    }
  }

  async function applyDelete(): Promise<void> {
    if (confirm === null || confirmBusy) {
      return;
    }

    const target = confirm;
    confirmBusy = true;
    error = '';

    try {
      if (target.kind === 'message') {
        const removed = messages.find((message) => message.id === target.id);
        await deleteChatMessage(target.id);

        if (destroyed) {
          return;
        }

        for (const attachment of removed?.attachments ?? []) {
          const preview = attachmentPreviews[attachment.id];

          if (preview) {
            URL.revokeObjectURL(preview);
            delete attachmentPreviews[attachment.id];
          }
        }

        messages = messages.filter((message) => message.id !== target.id);

        if (editingId === target.id) {
          cancelEdit();
        }

        announceChat('Сообщение удалено');
      } else {
        await deleteChatAttachment(target.id);

        if (destroyed) {
          return;
        }

        messages = messages.map((message) => {
          const attachments = message.attachments.filter((attachment) => attachment.id !== target.id);

          return {
            ...message,
            // У сообщения без текста больше нечего править.
            can_edit:
              attachments.length !== message.attachments.length
                ? message.can_edit && message.body.trim() !== ''
                : message.can_edit,
            attachments
          };
        });
        const preview = attachmentPreviews[target.id];

        if (preview) {
          URL.revokeObjectURL(preview);
          delete attachmentPreviews[target.id];
        }

        announceChat('Вложение удалено');
      }

      confirm = null;
    } catch (cause) {
      if (cause instanceof ApiError && cause.code === 'edit_window_expired') {
        messages = messages.map((message) => {
          if (target.kind === 'message' && message.id === target.id) {
            return { ...message, can_edit: false, can_delete: false };
          }

          if (
            target.kind === 'attachment' &&
            message.attachments.some((item) => item.id === target.id)
          ) {
            return {
              ...message,
              can_edit: message.can_edit && message.body.trim() !== '',
              attachments: message.attachments.map((item) =>
                item.id === target.id ? { ...item, can_delete: false } : item
              )
            };
          }

          return message;
        });
        announceChat(cause.message);
      }

      error = cause instanceof ApiError ? cause.message : 'Не удалось удалить';
    } finally {
      confirmBusy = false;
    }
  }

  async function scrollDown(): Promise<void> {
    await tick();

    if (destroyed) {
      return;
    }

    if (scroller) {
      scroller.scrollTop = scroller.scrollHeight;
    }
  }

  async function backToList(): Promise<void> {
    showList = true;
    syncThreadParam(null);
    await tick();

    if (destroyed) {
      return;
    }

    const target =
      document.querySelector<HTMLButtonElement>('.thread[aria-current="true"]') ??
      document.querySelector<HTMLButtonElement>('.thread') ??
      document.querySelector<HTMLButtonElement>('.toolbar-menu-root button');
    target?.focus();
  }

  function refreshUnread(): void {
    window.dispatchEvent(new Event('crm:unread-refresh'));
  }

  function announceChat(text: string): void {
    chatAnnouncement = '';
    requestAnimationFrame(() => {
      if (!destroyed) {
        chatAnnouncement = text;
      }
    });
  }

  function autoGrowComposer(element: HTMLTextAreaElement | null): void {
    if (element === null || destroyed) {
      return;
    }

    element.style.height = 'auto';
    element.style.height = `${Math.min(element.scrollHeight, 160)}px`;
  }

  function useReply(text: string): void {
    body = text;
    scheduleDraftSave();
    announceChat('Текст подставлен в поле ввода');
    composerEl?.focus();
    requestAnimationFrame(() => autoGrowComposer(composerEl));
  }

  function threadTitle(thread: ChatThread): string {
    if (thread.peer) {
      return isStaff ? thread.peer.name : `Менеджер: ${thread.peer.name}`;
    }

    return isStaff ? thread.client.name : 'Менеджер: не назначен';
  }

  async function openPicker(): Promise<void> {
    pickerOpen = true;
    pickerQuery = '';
    pickerError = '';
    pickerSelected = null;
    pickerTab = appSettings.clientsEnabled ? 'clients' : 'staff';
    await loadPicker();
  }

  let pickerSeq = 0;
  let pickerTimer: ReturnType<typeof setTimeout> | undefined;

  function switchPickerTab(tab: 'clients' | 'staff'): void {
    pickerTab = tab;
    pickerSelected = null;
  }

  function onPickerInput(): void {
    pickerSelected = null;
    clearTimeout(pickerTimer);
    pickerTimer = setTimeout(() => void loadPicker(), 250);
  }

  async function loadPicker(): Promise<void> {
    const seq = ++pickerSeq;
    pickerBusy = true;
    pickerError = '';

    try {
      const query = pickerQuery.trim();
      const needle = query.toLowerCase();
      const clientsPromise = appSettings.clientsEnabled
        ? listClients(query, 1, 50)
        : Promise.resolve(null);
      const [clients, staff] = await Promise.all([clientsPromise, listManagers()]);
      if (seq !== pickerSeq) {
        return;
      }

      pickerClients = clients?.items.filter((client) => client.active) ?? [];
      pickerStaff = staff.items.filter((item) => {
        if (item.id === auth.user?.id) {
          return false;
        }

        return (
          needle === '' ||
          item.name.toLowerCase().includes(needle) ||
          item.login.toLowerCase().includes(needle)
        );
      });
    } catch (cause) {
      if (seq === pickerSeq) {
        pickerError = cause instanceof ApiError ? cause.message : 'Не удалось загрузить список';
      }
    } finally {
      if (seq === pickerSeq) {
        pickerBusy = false;
      }
    }
  }

  async function startWith(peerId: number): Promise<void> {
    pickerBusy = true;
    pickerError = '';

    try {
      const thread = await startThread(peerId);

      if (destroyed) {
        return;
      }

      const data = await listThreads();

      if (destroyed) {
        return;
      }

      threads = data.items;
      pickerOpen = false;
      await open(thread.id);
    } catch (cause) {
      pickerError = cause instanceof ApiError ? cause.message : 'Не удалось начать чат';
    } finally {
      pickerBusy = false;
    }
  }
</script>

<section class="page" class:conversation={!showList && activeId !== null}>
  <PageToolbar title="Чат" actionsLabel="Действия с чатом">
    {#snippet actions()}
      <ToolbarMenu
        label="Действия с чатом"
        search={isStaff && threads.length > 0
          ? {
              value: threadQuery,
              historyKey: 'chat',
              title: 'Поиск по диалогам',
              placeholder: 'Имя, компания, логин',
              onsearch: (query) => {
                threadQuery = query;
                persistQuery();
              },
              onclear: () => {
                threadQuery = '';
                persistQuery();
              }
            }
          : undefined}
        items={[
          { id: 'refresh', label: 'Обновить', icon: 'refresh', disabled: loading, onclick: () => void pollThreads(true) },
          ...(isStaff
            ? [{ id: 'new', label: 'Новый чат', icon: 'plus', dialog: true, onclick: () => void openPicker() }]
            : [])
        ]}
      />
    {/snippet}
  </PageToolbar>

  <div class="sr-only" role="status" aria-live="polite">{chatAnnouncement}</div>

  <div class="list-pane" class:hidden={!showList && activeId !== null}>
    {#if error && activeId === null}
      <div class="alert" role="alert">{error}</div>
    {/if}

    {#if loading}
      <div class="center"><LogoLoader size={30} label="Загружаем данные…" /></div>
    {:else if threads.length === 0}
      <div class="empty">Диалогов нет</div>
    {:else if filteredThreads.length === 0}
      <div class="empty">Ничего не найдено</div>
    {:else}
      <div class="threads">
        {#each filteredThreads as thread (thread.id)}
          <button
            type="button"
            class="thread"
            class:active={thread.id === activeId}
            class:kind-client={thread.kind === 'client'}
            class:kind-staff={thread.kind === 'staff'}
            aria-current={thread.id === activeId ? 'true' : undefined}
            onclick={() => void open(thread.id)}
          >
            <div class="row">
              <span class="avatar" aria-hidden="true">{initials(threadTitle(thread))}</span>
              <span class="name">{threadTitle(thread)}</span>
              <span class="row-tags">
                <span class="when" title={formatDateTime(thread.last_message_at)}>
                  {shortWhen(thread.last_message_at)}
                </span>
                {#if thread.unread > 0}
                  <span class="badge"><span class="sr-only">Непрочитанных: </span>{thread.unread}</span>
                {/if}
              </span>
            </div>
            {#if thread.last_message}
              <div class="preview">
                {thread.last_message.user.name.split(' ')[0]}: {thread.last_message.body}
              </div>
            {/if}
          </button>
        {/each}
      </div>
    {/if}
  </div>

  <div class="chat-pane" class:hidden={showList || activeId === null}>
    {#if activeId === null}
      <div class="placeholder">Выберите диалог</div>
    {:else}
      <header class="chat-head" aria-labelledby="chat-thread-title">
        <button
          type="button"
          class="back"
          aria-label="Назад к списку диалогов"
          onclick={() => void backToList()}
        >
          <Icon name="arrow-left" size={16} />
        </button>
        <span
          class="avatar"
          class:staff={active?.kind === 'staff'}
          aria-hidden="true"
        >{initials(active ? threadTitle(active) : '')}</span>
        <div class="who">
          <h2 id="chat-thread-title" bind:this={headingEl} class="name" tabindex="-1">
            {active ? threadTitle(active) : ''}
          </h2>
          <div class="sub">{headerSubtitle}</div>
        </div>
        <div class="head-meta">
          <span class="kind-chip" class:staff={active?.kind === 'staff'}>
            {active?.kind === 'client' ? 'Клиент' : 'Коллега'}
          </span>
          {#if !canPost}
            <span class="readonly-chip">Только чтение</span>
          {/if}
        </div>
        {#if isStaff && active && active.client.id > 0}
          <a
            class="head-link"
            href={`#${withReturnTo(`/clients/${active.client.id}`, currentFullRoute)}`}
            aria-label="Открыть карточку клиента"
            title="Карточка клиента"
          >
            <Icon name="user" size={16} />
          </a>
        {/if}
      </header>

      <div
        class="messages"
        bind:this={scroller}
        role="log"
        aria-live="polite"
        aria-relevant="additions"
        aria-labelledby="chat-thread-title"
      >
        {#each messages as message, index (message.id)}
          {#if index === 0 || !sameDay(messages[index - 1], message)}
            <div class="day-sep"><span>{dayLabel(message.created_at)}</span></div>
          {/if}
          <div
            class="message"
            data-id={message.id}
            class:mine={message.is_mine}
            class:grouped={sameAuthor(messages[index - 1], message)}
          >
            {#if !message.is_mine && !sameAuthor(messages[index - 1], message)}
              <div class="author">
                {#if message.user.level >= 10}
                  <a
                    class="author-link"
                    href={`#${withReturnTo(`/users/${message.user.id}`, currentFullRoute)}`}
                  >{message.user.name}</a>
                {:else}
                  {message.user.name}
                {/if}
              </div>
            {/if}
            {#if editingId === message.id}
              <div class="message-edit">
                <textarea
                  bind:value={editBody}
                  rows="2"
                  aria-label="Редактируемый текст сообщения"
                  onkeydown={(event) => {
                    if (event.isComposing || event.keyCode === 229) {
                      return;
                    }

                    if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
                      event.preventDefault();
                      void saveEdit();
                    }

                    if (event.key === 'Escape') {
                      event.preventDefault();
                      void cancelEdit();
                    }
                  }}
                ></textarea>
                <div class="message-edit-actions">
                  <Button size="sm" variant="ghost" onclick={cancelEdit}>Отмена</Button>
                  <Button
                    size="sm"
                    loading={editBusy}
                    disabled={editBody.trim() === ''}
                    onclick={() => void saveEdit()}
                  >
                    Сохранить
                  </Button>
                </div>
              </div>
            {:else if message.body}
              <div class="bubble">{message.body}</div>
            {/if}
            {#if message.request}
              <a
                class="request-chip"
                href={`#${withReturnTo(`/requests/${message.request.id}`, currentFullRoute)}`}
              >
                Заявка {message.request.number}
              </a>
            {/if}
            {#if message.attachments.length > 0}
              <div class="attachments">
                {#each message.attachments as attachment (attachment.id)}
                  <div class="attachment-row">
                    <button
                      type="button"
                      class="attachment"
                      title={`Скачать ${attachment.name}`}
                      onclick={() => void downloadAttachment(attachment.id, attachment.name)}
                    >
                      {#if attachmentPreviews[attachment.id]}
                        <img
                          class="attachment-preview"
                          src={attachmentPreviews[attachment.id]}
                          alt=""
                          loading="lazy"
                        />
                      {:else}
                        <span class="clip" aria-hidden="true">⇩</span>
                      {/if}
                      <span class="attachment-meta">
                        <span class="file-name">{attachment.name}</span>
                        <span class="file-kind">
                          {attachmentKind(attachment.mime, attachment.name)} · {formatSize(attachment.size)}
                        </span>
                      </span>
                    </button>
                    {#if attachment.can_delete}
                      <button
                        type="button"
                        class="attachment-remove"
                        title="Удалить вложение"
                        aria-label={`Удалить вложение ${attachment.name}`}
                        onclick={() =>
                          (confirm = { kind: 'attachment', id: attachment.id, name: attachment.name })}
                      >
                        <Icon name="close" size={14} />
                      </button>
                    {/if}
                  </div>
                {/each}
              </div>
            {/if}
            <div class="message-meta">
              {#if !sameAuthor(messages[index + 1], message)}
                <div class="time" title={formatDateTime(message.created_at)}>
                  {shortWhen(message.created_at)}
                </div>
              {/if}
              {#if message.edited_at}
                <span class="edited" title={formatDateTime(message.edited_at)}>· изменено</span>
              {/if}
              {#if message.can_edit || message.can_delete}
                <div class="message-actions">
                  {#if message.can_edit}
                    <button
                      type="button"
                      class="msg-action"
                      title="Редактировать сообщение"
                      aria-label="Редактировать сообщение"
                      onclick={() => void startEdit(message)}
                    >
                      <Icon name="edit" size={14} />
                    </button>
                  {/if}
                  {#if message.can_delete}
                    <button
                      type="button"
                      class="msg-action danger"
                      title="Удалить сообщение"
                      aria-label="Удалить сообщение"
                      onclick={() => (confirm = { kind: 'message', id: message.id })}
                    >
                      <Icon name="trash" size={14} />
                    </button>
                  {/if}
                </div>
              {/if}
            </div>
          </div>
        {/each}
      </div>

      {#if canPost && isStaff && replies.length > 0}
        <div class="replies">
          {#each replies as reply (reply.id)}
            <button type="button" class="chip" onclick={() => useReply(reply.body)}>{reply.body}</button>
          {/each}
        </div>
      {/if}

      {#if error}
        <div class="alert" role="alert">{error}</div>
      {/if}

      {#if pendingFiles.length > 0}
        <div class="pending">
          {#each pendingFiles as file, index (file.name + index)}
            <span class="pending-file">
              {file.name} · {formatSize(file.size)}
              <button type="button" onclick={() => removePending(index)} aria-label="Убрать">×</button>
            </span>
          {/each}
        </div>
      {/if}

      {#if !canPost}
        <div class="readonly-hint">Отправка сообщений в этом диалоге недоступна</div>
      {/if}

      {#if canPost}
        <div class="composer-wrap">
          <form
            class="composer"
            onsubmit={(event) => {
              event.preventDefault();
              void send();
            }}
          >
            <div class="composer-field">
              <label class="attach" title="Прикрепить файл (до 10 МБ)">
                <input
                  bind:this={fileInput}
                  type="file"
                  multiple
                  aria-label="Прикрепить файл"
                  accept=".jpg,.jpeg,.png,.webp,.pdf,.xls,.xlsx,.doc,.docx,.txt,.zip,.rar"
                  onchange={onFilesChange}
                />
                <Icon name="files" size={16} />
              </label>
              <textarea
                bind:this={composerEl}
                bind:value={body}
                placeholder="Введите сообщение…"
                aria-label="Текст сообщения"
                aria-describedby="composer-hint"
                rows="2"
                oninput={(event) => {
                  autoGrowComposer(event.currentTarget);
                  scheduleDraftSave();
                }}
                onkeydown={(event) => {
                  if (event.isComposing || event.keyCode === 229) {
                    return;
                  }

                  if (event.key === 'Enter' && !event.shiftKey) {
                    event.preventDefault();
                    void send();
                  }
                }}
              ></textarea>
              <button
                type="submit"
                class="send"
                aria-label="Отправить сообщение"
                title="Отправить (Enter)"
                disabled={sending || (body.trim() === '' && pendingFiles.length === 0)}
              >
                {#if sending}
                  <Spinner size={16} />
                {:else}
                  <Icon name="send" size={18} />
                {/if}
              </button>
            </div>
          </form>
          <div class="composer-hint" id="composer-hint">
            Enter — отправить · Shift+Enter — новая строка · файлы до 10 МБ
          </div>
        </div>
      {/if}
    {/if}
  </div>

  <div class="picker-modal">
    <Modal
      open={pickerOpen}
      title="Новый чат"
      size="md"
      announcement={pickerBusy
        ? 'Поиск собеседников'
        : `Клиентов: ${pickerClients.length}. Сотрудников: ${pickerStaff.length}.`}
      onclose={() => (pickerOpen = false)}
    >
      <div class="picker">
        <input
          class="picker-search"
          bind:value={pickerQuery}
          aria-label="Поиск собеседника"
          placeholder={appSettings.clientsEnabled
            ? 'Поиск: имя, компания, логин, телефон'
            : 'Поиск: имя, логин'}
          data-autofocus
          oninput={onPickerInput}
        />

        {#if pickerError}
          <div class="alert" role="alert">{pickerError}</div>
        {/if}

        {#if appSettings.clientsEnabled}
          <div class="picker-tabs" role="tablist" aria-label="Тип собеседника">
            <button
              type="button"
              role="tab"
              class:active={pickerTab === 'clients'}
              aria-selected={pickerTab === 'clients'}
              onclick={() => switchPickerTab('clients')}
            >
              Клиенты <span class="picker-count">{pickerClients.length}</span>
            </button>
            <button
              type="button"
              role="tab"
              class:active={pickerTab === 'staff'}
              aria-selected={pickerTab === 'staff'}
              onclick={() => switchPickerTab('staff')}
            >
              Сотрудники <span class="picker-count">{pickerStaff.length}</span>
            </button>
          </div>
        {/if}

        <div class="picker-list" role="tabpanel">
          {#if pickerBusy}
            <div class="center"><Spinner size={22} /></div>
          {:else if pickerTab === 'clients' && pickerClients.length > 0}
            {#each pickerClients as peer (peer.id)}
              <button
                type="button"
                class="picker-item"
                class:selected={pickerSelected?.kind === 'client' && pickerSelected.id === peer.id}
                aria-pressed={pickerSelected?.kind === 'client' && pickerSelected.id === peer.id}
                onclick={() => (pickerSelected = { kind: 'client', id: peer.id, name: peer.name })}
              >
                <span class="picker-name">{peer.name}</span>
                <span class="picker-sub">
                  {[peer.company, peer.phone].filter(Boolean).join(' · ') || peer.login}
                </span>
              </button>
            {/each}
          {:else if pickerTab === 'staff' && pickerStaff.length > 0}
            {#each pickerStaff as peer (peer.id)}
              <button
                type="button"
                class="picker-item"
                class:selected={pickerSelected?.kind === 'staff' && pickerSelected.id === peer.id}
                aria-pressed={pickerSelected?.kind === 'staff' && pickerSelected.id === peer.id}
                onclick={() => (pickerSelected = { kind: 'staff', id: peer.id, name: peer.name })}
              >
                <span class="picker-name">{peer.name}</span>
                <span class="picker-sub">{peer.level >= 50 ? 'администратор' : 'менеджер'}</span>
              </button>
            {/each}
          {:else}
            <p class="hint" role="status">Никого не найдено</p>
          {/if}
        </div>

        <div class="modal-actions">
          <Button variant="ghost" onclick={() => (pickerOpen = false)}>Отмена</Button>
          <Button
            loading={pickerBusy}
            disabled={pickerSelected === null}
            onclick={() => {
              if (pickerSelected) {
                void startWith(pickerSelected.id);
              }
            }}
          >
            Начать чат{pickerSelected ? `: ${pickerSelected.name}` : ''}
          </Button>
        </div>
      </div>
    </Modal>
  </div>

  <Modal
    open={confirm !== null}
    title={confirm?.kind === 'attachment' ? 'Удалить вложение?' : 'Удалить сообщение?'}
    announcement={confirmBusy ? 'Удаление' : ''}
    onclose={() => (confirm = null)}
  >
    <p class="confirm-text">
      {#if confirm?.kind === 'attachment'}
        Вложение «{confirm.name ?? ''}» будет удалено из чата для всех участников без возможности
        восстановить.
      {:else}
        Сообщение будет удалено из чата для всех участников вместе с вложениями, без возможности
        восстановить.
      {/if}
    </p>
    <div class="modal-actions">
      <Button variant="ghost" disabled={confirmBusy} onclick={() => (confirm = null)}>
        Отмена
      </Button>
      <Button variant="danger" loading={confirmBusy} onclick={() => void applyDelete()}>
        Удалить
      </Button>
    </div>
  </Modal>
</section>

<style>
  .page {
    display: grid;
    grid-template-columns: 320px minmax(0, 1fr);
    grid-template-rows: auto minmax(0, 1fr);
    gap: var(--space-3) var(--space-4);
    height: calc(100vh - 160px);
  }

  .page > :global(.page-toolbar) {
    grid-column: 1 / -1;
  }

  .list-pane,
  .chat-pane {
    grid-row: 2;
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
    min-width: 0;
    min-height: 0;
  }

  .picker {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    min-width: 0;
  }

  .picker-search {
    padding: 8px 12px;
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    background: var(--surface);
    font: inherit;
    font-size: 14px;
    color: var(--text);
  }

  .picker-tabs {
    display: flex;
    gap: var(--space-2);
    border-bottom: 1px solid var(--border);
  }

  .picker-tabs button {
    padding: 8px 12px;
    border: none;
    border-bottom: 2px solid transparent;
    background: none;
    font: inherit;
    font-size: 13px;
    color: var(--muted);
    cursor: pointer;
  }

  .picker-tabs button.active {
    border-bottom-color: var(--primary);
    color: var(--primary);
    font-weight: 600;
  }

  .picker-count {
    margin-left: 4px;
    padding: 0 6px;
    border-radius: var(--radius-pill);
    background: color-mix(in srgb, var(--primary) 12%, var(--surface));
    font-size: 11px;
  }

  .picker-list {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
    max-height: 48vh;
    min-height: 80px;
    overflow-y: auto;
  }

  .picker-item {
    display: flex;
    flex-direction: column;
    gap: 2px;
    text-align: left;
    padding: 10px 12px;
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    background: var(--surface);
    font: inherit;
    color: inherit;
    cursor: pointer;
  }

  .picker-item:hover {
    border-color: var(--primary);
  }

  .picker-item.selected {
    border-color: var(--primary);
    background: color-mix(in srgb, var(--primary) 8%, var(--surface));
  }

  .picker-name {
    font-weight: 500;
  }

  .picker-sub {
    font-size: 13px;
    color: var(--muted);
  }

  .hint {
    margin: 0;
    color: var(--muted);
    font-size: 13px;
  }

  .threads {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    overflow-y: auto;
  }

  .thread {
    display: flex;
    flex-direction: column;
    gap: 2px;
    min-width: 0;
    text-align: left;
    padding: var(--space-3);
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
    cursor: pointer;
    font: inherit;
    color: inherit;
  }

  .thread.active {
    border-color: var(--primary);
  }

  .thread.kind-client {
    border-left: 3px solid var(--primary);
  }

  .thread.kind-staff {
    border-left: 3px solid var(--success);
  }

  .thread .row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-2);
  }

  .avatar {
    display: inline-grid;
    flex: 0 0 auto;
    place-items: center;
    width: 32px;
    height: 32px;
    border-radius: var(--radius-pill);
    background: color-mix(in srgb, var(--primary) 12%, var(--surface));
    color: var(--primary);
    font-size: 12px;
    font-weight: 600;
  }

  .thread.kind-staff .avatar {
    background: color-mix(in srgb, var(--success) 14%, var(--surface));
    color: var(--success-text);
  }

  .thread .name {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    font-weight: 500;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .row-tags {
    display: inline-flex;
    flex: 0 0 auto;
    align-items: center;
    gap: 6px;
  }

  .readonly-hint {
    padding: 8px 12px;
    border-radius: var(--radius-sm);
    background: color-mix(in srgb, var(--primary) 8%, var(--surface));
    color: var(--muted);
    font-size: 13px;
  }

  .badge {
    min-width: 20px;
    padding: 0 6px;
    border-radius: 999px;
    background: var(--primary);
    color: var(--on-primary);
    font-size: 12px;
    line-height: 18px;
    text-align: center;
  }

  .preview {
    font-size: 13px;
    color: var(--muted);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .when {
    font-size: 12px;
    color: var(--muted);
  }

  .chat-pane {
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
    padding: var(--space-3);
  }

  .chat-head {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    min-height: 56px;
    padding: var(--space-2) 0;
    border-bottom: 1px solid var(--border);
  }

  .back,
  .head-link {
    display: inline-flex;
    flex: 0 0 auto;
    align-items: center;
    justify-content: center;
    width: 32px;
    height: 32px;
    padding: 0;
    border: none;
    border-radius: var(--radius-sm);
    background: transparent;
    color: var(--muted);
    cursor: pointer;
    transition: background-color 0.12s ease, color 0.12s ease;
  }

  .back {
    display: none;
  }

  .back:hover,
  .head-link:hover,
  .back:focus-visible,
  .head-link:focus-visible {
    background: var(--primary-bg);
    color: var(--primary);
  }

  .back:active,
  .head-link:active {
    background: var(--fill-hover);
  }

  .chat-head .avatar {
    display: inline-grid;
    flex: 0 0 auto;
    place-items: center;
    width: 40px;
    height: 40px;
    border-radius: var(--radius-pill);
    background: color-mix(in srgb, var(--primary) 12%, var(--surface));
    color: var(--primary);
    font-size: 13px;
    font-weight: 600;
  }

  .chat-head .avatar.staff {
    background: color-mix(in srgb, var(--success) 14%, var(--surface));
    color: var(--success-text);
  }

  .who {
    display: flex;
    flex: 1;
    flex-direction: column;
    gap: 2px;
    min-width: 0;
  }

  .who .name {
    margin: 0;
    overflow: hidden;
    color: var(--text);
    font-size: var(--font-lg);
    font-weight: 600;
    line-height: 1.3;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .who .name:focus {
    outline: none;
  }

  .who .sub {
    overflow: hidden;
    color: var(--muted);
    font-size: 12px;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .head-meta {
    display: flex;
    flex: 0 0 auto;
    gap: 6px;
  }

  .kind-chip,
  .readonly-chip {
    padding: 3px 10px;
    border: 1px solid color-mix(in srgb, var(--primary) 45%, var(--border));
    border-radius: var(--radius-pill);
    color: var(--primary);
    font-size: 11px;
    white-space: nowrap;
  }

  .kind-chip.staff {
    border-color: color-mix(in srgb, var(--success) 45%, var(--border));
    color: var(--success-text);
  }

  .readonly-chip {
    border-color: var(--border);
    color: var(--muted);
  }


  .messages {
    flex: 1;
    overflow-y: auto;
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    padding: var(--space-2) 0;
  }

  .day-sep {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    margin: var(--space-2) 0;
    color: var(--muted);
    font-size: 12px;
  }

  .day-sep::before,
  .day-sep::after {
    content: '';
    flex: 1;
    height: 1px;
    background: var(--border);
  }

  .message {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 2px;
    max-width: 78%;
  }

  .message.mine {
    align-self: flex-end;
    align-items: flex-end;
  }

  .message.grouped .bubble {
    border-top-left-radius: 4px;
    border-top-right-radius: 4px;
  }

  .message:has(+ .message.grouped) .bubble {
    border-bottom-left-radius: 4px;
    border-bottom-right-radius: 4px;
  }

  .message.grouped {
    margin-top: -6px;
  }

  .author {
    font-size: 12px;
    color: var(--muted);
  }

  .author-link {
    color: var(--muted);
    text-decoration: underline;
    text-decoration-color: color-mix(in srgb, var(--muted) 35%, transparent);
    text-underline-offset: 2px;
  }

  .author-link:hover {
    color: var(--primary);
    text-decoration-color: var(--primary);
  }

  .bubble {
    padding: 8px 12px;
    border-radius: 12px;
    background: color-mix(in srgb, var(--primary) 8%, var(--surface));
    border: 1px solid var(--border);
    white-space: pre-wrap;
    word-break: break-word;
    font-size: 14px;
  }

  .message.mine .bubble {
    background: var(--primary);
    border-color: var(--primary);
    color: var(--on-primary);
  }

  .request-chip {
    align-self: flex-start;
    padding: 2px 10px;
    border: 1px solid var(--border);
    border-radius: 999px;
    background: var(--surface);
    font-size: 11px;
    color: var(--primary);
    text-decoration: none;
  }

  .request-chip:hover {
    border-color: var(--primary);
  }

  .message.mine .request-chip {
    align-self: flex-end;
  }

  .time {
    font-size: 11px;
    color: var(--muted);
  }

  .message-meta {
    display: flex;
    align-items: center;
    gap: 6px;
    min-height: 20px;
  }

  .edited {
    color: var(--muted);
    font-size: 11px;
  }

  .message-actions {
    display: flex;
    gap: 2px;
    opacity: 0;
    transition: opacity 0.15s ease;
  }

  .message:hover .message-actions,
  .message:focus-within .message-actions {
    opacity: 1;
  }

  .msg-action {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 26px;
    height: 26px;
    padding: 0;
    border: none;
    border-radius: var(--radius-xs);
    background: none;
    color: var(--muted);
    cursor: pointer;
  }

  .msg-action:hover {
    background: color-mix(in srgb, var(--primary) 10%, var(--surface));
    color: var(--primary);
  }

  .msg-action.danger:hover {
    background: var(--danger-bg);
    color: var(--danger);
  }

  .message-edit {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    width: min(360px, 100%);
  }

  .message-edit textarea {
    box-sizing: border-box;
    width: 100%;
    padding: 8px 10px;
    border: 1px solid var(--primary-border);
    border-radius: var(--radius-sm);
    background: var(--surface);
    color: var(--text);
    font: inherit;
    font-size: 14px;
    resize: vertical;
  }

  .message-edit-actions {
    display: flex;
    justify-content: flex-end;
    gap: var(--space-2);
  }

  .attachments {
    display: flex;
    flex-direction: column;
    gap: 4px;
    max-width: 100%;
  }

  .attachment-row {
    display: flex;
    align-items: stretch;
    gap: 2px;
    min-width: 0;
  }

  .attachment-row .attachment {
    flex: 1;
  }

  .attachment-remove {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 30px;
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    background: var(--surface);
    color: var(--muted);
    cursor: pointer;
  }

  .attachment-remove:hover {
    border-color: var(--danger);
    color: var(--danger);
  }

  .confirm-text {
    margin: 0;
    color: var(--text);
    font-size: 14px;
    line-height: 1.5;
  }

  .attachment {
    display: flex;
    align-items: center;
    gap: 8px;
    min-width: 44px;
    min-height: 44px;
    padding: 6px 10px;
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    background: var(--surface);
    font: inherit;
    font-size: 13px;
    color: inherit;
    cursor: pointer;
    text-align: left;
  }

  .attachment:hover {
    border-color: var(--primary);
  }

  .clip {
    color: var(--primary);
  }

  .attachment-preview {
    width: 36px;
    height: 36px;
    flex: 0 0 auto;
    border-radius: var(--radius-xs);
    object-fit: cover;
  }

  .attachment-meta {
    display: flex;
    flex-direction: column;
    gap: 2px;
    min-width: 0;
  }

  .file-name {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .file-kind {
    font-size: 11px;
    color: var(--muted);
    white-space: nowrap;
  }

  .pending {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-2);
  }

  .pending-file {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 4px 10px;
    border: 1px dashed var(--border);
    border-radius: 999px;
    font-size: 12px;
    color: var(--muted);
  }

  .pending-file button {
    border: none;
    background: none;
    color: var(--muted);
    cursor: pointer;
    font-size: 14px;
    line-height: 1;
    padding: 0;
  }

  .attach {
    position: absolute;
    left: 0;
    bottom: 0;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 40px;
    height: 40px;
    border-radius: var(--radius-sm);
    color: var(--muted);
    cursor: pointer;
  }

  .attach:hover,
  .attach:focus-within {
    color: var(--primary);
  }

  .attach input {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
  }

  .attach:focus-within {
    border-color: var(--primary);
    box-shadow: inset 0 0 0 2px var(--focus-soft);
  }

  .replies {
    display: flex;
    gap: var(--space-2);
    overflow-x: auto;
    padding-bottom: 2px;
  }

  .chip {
    flex: 0 0 auto;
    max-width: 260px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    padding: 5px 12px;
    border: 1px solid var(--border);
    border-radius: 999px;
    background: var(--surface);
    color: var(--muted);
    font: inherit;
    font-size: 12px;
    cursor: pointer;
  }

  .chip:hover {
    border-color: var(--primary);
    color: var(--primary);
  }

  .composer-wrap {
    position: sticky;
    bottom: 0;
    display: flex;
    flex-direction: column;
    gap: 4px;
    padding-top: var(--space-2);
    background: var(--surface);
  }

  .composer-hint {
    padding-left: 2px;
    font-size: 11px;
    color: var(--muted);
  }

  .composer-field {
    position: relative;
    display: flex;
    align-items: flex-end;
    width: 100%;
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    background: var(--surface);
  }

  .composer-field:focus-within {
    border-color: var(--primary-border);
    box-shadow: inset 0 0 0 2px var(--focus-soft);
  }

  .composer textarea {
    flex: 1 1 auto;
    min-width: 0;
    max-height: 160px;
    resize: none;
    overflow-y: auto;
    padding: 9px 48px 9px 44px;
    border: none;
    background: transparent;
    font: inherit;
    font-size: 14px;
    color: var(--text);
  }

  .composer textarea:focus {
    outline: none;
  }

  .send {
    position: absolute;
    right: 0;
    bottom: 0;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 40px;
    height: 40px;
    border: none;
    border-radius: var(--radius-sm);
    background: none;
    color: var(--primary);
    cursor: pointer;
  }

  .send:hover:not(:disabled) {
    background: color-mix(in srgb, var(--primary) 10%, var(--surface));
  }

  .send:disabled {
    color: var(--muted);
    cursor: not-allowed;
  }

  .placeholder,
  .empty {
    color: var(--muted);
    text-align: center;
    padding: var(--space-6);
  }

  .placeholder {
    margin: auto;
  }

  .alert {
    padding: 8px 12px;
    border-radius: var(--radius-sm);
    background: var(--danger-bg);
    color: var(--danger);
    font-size: 13px;
  }

  .center {
    display: grid;
    place-items: center;
    padding: var(--space-6);
  }

  @media (pointer: coarse) {
    .back {
      display: inline-flex;
    }

    .attach,
    .send,
    .back,
    .head-link,
    .chip,
    .pending-file button,
    .attachment,
    .attachment-remove,
    .msg-action,
    .message-edit :global(button),
    .picker-tabs button,
    .picker-search {
      min-width: 44px;
      min-height: 44px;
    }

    .message-actions {
      opacity: 1;
    }

    .composer textarea {
      padding-left: 52px;
      padding-right: 52px;
    }
  }

  @media (max-width: 720px) {
    /* Чат заполняет остаток main (шапка, баннер и нижняя навигация уже учтены layout-ом). */
    .page {
      flex: 1 1 0;
      grid-template-columns: minmax(0, 1fr);
      grid-template-rows: auto minmax(0, 1fr);
      height: auto;
      min-height: 0;
    }

    .list-pane.hidden,
    .chat-pane.hidden {
      display: none;
    }

    .chat-pane {
      min-height: 0;
    }

    .messages {
      min-height: 0;
    }

    .back,
    .head-link {
      display: inline-flex;
      width: 44px;
      height: 44px;
    }

    .head-meta {
      display: none;
    }

    .who .name {
      font-size: var(--font-md);
    }

    .message {
      max-width: 88%;
    }

    .composer-wrap {
      padding-bottom: env(safe-area-inset-bottom);
    }

    /* На телефоне подсказка не занимает место — она остаётся в aria-describedby. */
    .composer-hint {
      display: none;
    }

    .picker-list {
      max-height: 40vh;
    }

    /* Пикер на мобильном — bottom sheet вместо центрированной модалки. */
    .picker-modal :global(.overlay) {
      place-items: end center;
      padding: 0;
    }

    .picker-modal :global(.dialog) {
      width: 100%;
      max-height: 88vh;
      border-radius: var(--radius-md) var(--radius-md) 0 0;
      padding: var(--space-4) var(--space-4)
        calc(var(--space-4) + env(safe-area-inset-bottom));
    }
  }
</style>
