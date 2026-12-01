/**
 * Чистая часть hash-роутера: ключ маршрута и разбор back-стека открытых
 * страниц. Сам роутер держит DOM-историю браузера, здесь — без DOM-зависимой
 * логики, поэтому такие функции легко тестировать.
 */

export interface RouteState {
  path: string;
  query: URLSearchParams;
}

/** Составной ключ маршрута: путь + query. */
export function routeKey(path: string, query: URLSearchParams): string {
  const qs = query.toString();
  return qs ? `${path}?${qs}` : path;
}

/**
 * Разрешает стек после события hashchange (браузерный back/forward или
 * внешний переход на другой маршрут).
 *
 * - `nextKey === top` — своё push-навигационное событие: стек не трогаем;
 * - иначе — пользователь вернулся назад: отрезаем стек до целевой записи;
 * - ключа в стеке нет (вперёд за пределами или внешний переход) — начинаем
 *   стек заново с текущего маршрута.
 */
export function resolveBackStack(stack: string[], nextKey: string): string[] {
  const top = stack[stack.length - 1];
  if (nextKey === top) {
    return stack;
  }

  const index = stack.lastIndexOf(nextKey);
  if (index < 0) {
    return [nextKey];
  }

  return stack.slice(0, index + 1);
}
