import { resolveBackStack, routeKey, type RouteState } from './router-history';

export type { RouteState } from './router-history';

interface HistoryScrollState {
  crmNavId?: string;
  crmScroll?: number;
}

function normalize(path: string): string {
  if (!path) return '/';
  return path.startsWith('/') ? path : `/${path}`;
}

function parse(hash: string): RouteState {
  const raw = hash.startsWith('#') ? hash.slice(1) : hash;
  const [path, queryString = ''] = raw.split('?');
  return { path: normalize(path), query: new URLSearchParams(queryString) };
}

class Router {
  current = $state<RouteState>(parse(window.location.hash));

  /**
   * Back-стек открытых страниц: последний элемент — текущий маршрут,
   * более ранние — страницы, к которым пользователь может вернуться назад.
   */
  private stack: string[] = [];

  private navSeq = 0;

  private scrollByNav = new Map<string, number>();

  private scrollTimer: ReturnType<typeof setTimeout> | null = null;

  constructor() {
    const initial = parse(window.location.hash);
    this.stack = [routeKey(initial.path, initial.query)];

    // Прокрутку восстанавливаем сами, чтобы не дублировать записи истории.
    if ('scrollRestoration' in window.history) {
      window.history.scrollRestoration = 'manual';
    }
    window.addEventListener('hashchange', () => this.onHashChange());
    // Ссылки `<a href="#/…">` меняют hash без router.navigate — позицию
    // всё равно нужно сохранить в текущей записи истории.
    window.addEventListener(
      'scroll',
      () => {
        if (this.scrollTimer !== null) {
          return;
        }
        this.scrollTimer = setTimeout(() => {
          this.scrollTimer = null;
          this.recordScroll();
        }, 120);
      },
      { passive: true }
    );
  }

  private historyState(): HistoryScrollState {
    const state = window.history.state as HistoryScrollState | null;
    return state !== null && typeof state === 'object' ? state : {};
  }

  private navId(): string {
    const state = this.historyState();
    if (typeof state.crmNavId === 'string' && state.crmNavId !== '') {
      return state.crmNavId;
    }
    const id = `nav-${(this.navSeq += 1)}`;
    // replaceState не создаёт новой записи в истории.
    window.history.replaceState({ ...state, crmNavId: id }, '');
    return id;
  }

  private recordScroll(): void {
    const id = this.navId();
    const position = Math.max(0, Math.round(window.scrollY));
    const state = this.historyState();
    if (state.crmScroll !== position) {
      window.history.replaceState({ ...state, crmScroll: position }, '');
    }
    this.scrollByNav.set(id, position);
  }

  private saveScroll(): void {
    this.recordScroll();
  }

  private syncTo(state: RouteState): void {
    this.current = state;

    const id = this.navId();
    const state2 = this.historyState();
    const stored = typeof state2.crmScroll === 'number' ? state2.crmScroll : this.scrollByNav.get(id) ?? 0;
    const position = Number.isFinite(stored) && stored >= 0 ? stored : 0;
    this.scrollByNav.set(id, position);

    if (position === 0) {
      return;
    }

    // View загружается лениво: повторяем после отрисовки и завершения чанка.
    const restore = (): void => window.scrollTo(0, position);
    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(() => requestAnimationFrame(restore));
    }
    setTimeout(restore, 120);
  }

  private onHashChange(): void {
    const state = parse(window.location.hash);
    const key = routeKey(state.path, state.query);
    const top = this.stack[this.stack.length - 1];
    if (key !== top) {
      // Пришли на старую запись — отрезаем стек до неё (браузерный back/forward).
      this.stack = resolveBackStack(this.stack, key);
    }
    this.syncTo(state);
  }

  navigate(to: string, replace = false): void {
    this.saveScroll();
    const target = `#${normalize(to)}`;
    const state = parse(target);

    if (replace) {
      this.stack[this.stack.length - 1] = routeKey(state.path, state.query);
      window.location.replace(target);
      this.current = state;
      return;
    }

    const top = this.stack[this.stack.length - 1];
    const key = routeKey(state.path, state.query);
    if (key === top) {
      this.current = state;
      return;
    }

    // Хеш-навигация: браузер создаёт новую историческую запись и шлёт hashchange.
    this.stack.push(key);
    window.location.hash = normalize(to);
  }

  back(): void {
    void window.history.back();
  }

  forward(): void {
    void window.history.forward();
  }
}

export const router = new Router();

export { matchRoute } from './match-route';
