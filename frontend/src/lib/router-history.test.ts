import { describe, expect, it } from 'vitest';
import { resolveBackStack, routeKey } from './router-history';

describe('routeKey', () => {
  it('builds key from path only when query is empty', () => {
    expect(routeKey('/clients', new URLSearchParams())).toBe('/clients');
  });

  it('appends query string when present', () => {
    expect(routeKey('/clients/20', new URLSearchParams('returnTo=%2Fclients'))).toBe(
      '/clients/20?returnTo=%2Fclients'
    );
  });
});

describe('resolveBackStack', () => {
  it('keeps the stack untouched for the current (own push) entry', () => {
    const stack = ['/', '/requests', '/clients', '/clients/20?returnTo=%2Fclients'];
    expect(resolveBackStack(stack, '/clients/20?returnTo=%2Fclients')).toBe(stack);
  });

  it('truncates the stack to the entry reached by browser back', () => {
    const stack = ['/', '/requests', '/clients', '/clients/20?returnTo=%2Fclients'];
    expect(resolveBackStack(stack, '/clients')).toEqual(['/', '/requests', '/clients']);
  });

  it('resets the stack when the key is outside it', () => {
    const stack = ['/requests'];
    expect(resolveBackStack(stack, '/stocks')).toEqual(['/stocks']);
  });
});
