// @ts-ignore — test-only Node API, not part of the browser bundle
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import logo from './Logo.svelte?raw';

const indexHtml = readFileSync(new URL('../../../../index.html', import.meta.url), 'utf8');
const manifest = JSON.parse(
  readFileSync(new URL('../../../../public/manifest.webmanifest', import.meta.url), 'utf8')
) as { name: string; short_name: string; icons: { src: string; purpose: string }[] };
const mark = readFileSync(new URL('../../../../public/brand/crm7-mark.svg', import.meta.url), 'utf8');
const smallMark = readFileSync(
  new URL('../../../../public/brand/crm7-mark-small.svg', import.meta.url),
  'utf8'
);
const monoMark = readFileSync(
  new URL('../../../../public/brand/crm7-mark-mono.svg', import.meta.url),
  'utf8'
);

describe('brand assets', () => {
  it('рисует «7» внутри облака, а не галочку', () => {
    expect(logo).toContain('d="M23 21h18L30 38"');
    expect(logo).not.toContain('M24 30l5 5 11-11');
    expect(logo).toContain('aria-label="CRM7"');
  });

  it('подключает svg-иконку и png-фолбэк', () => {
    expect(indexHtml).toContain('href="./brand/crm7-mark-small.svg"');
    expect(indexHtml).toContain('href="./favicon-32.png"');
    expect(indexHtml).toContain('href="./apple-touch-icon.png"');
  });

  it('объявляет maskable-иконки в манифесте', () => {
    expect(manifest.short_name).toBe('CRM7');
    expect(manifest.name).toContain('CRM7');
    expect(manifest.icons.filter((icon) => icon.purpose === 'maskable')).toHaveLength(2);
    expect(manifest.icons.some((icon) => icon.src === './icon-512.png')).toBe(true);
  });

  it('держит знак в безопасной зоне maskable-версии', () => {
    expect(monoMark).toContain('mask="url(#crm7MonoMask)"');
    expect(mark).toContain('aria-label="CRM7"');
    expect(smallMark).toContain('stroke-width="7"');
  });
});
