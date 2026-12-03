// @ts-ignore — test-only Node API, not part of the browser bundle
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import loader from './LogoLoader.svelte?raw';
import lazyView from '../LazyView.svelte?raw';
import app from '../../../App.svelte?raw';
import mainTs from '../../../main.ts?raw';
import requestCard from '../../../views/RequestCard.svelte?raw';
import clientCard from '../../../views/ClientCard.svelte?raw';
import reports from '../../../views/Reports.svelte?raw';
import chat from '../../../views/Chat.svelte?raw';

const indexHtml = readFileSync(new URL('../../../../index.html', import.meta.url), 'utf8');

describe('logo loader', () => {
  it('строит лоадер вокруг знака и объявляет загрузку скринридеру', () => {
    expect(loader).toContain("import Logo from './Logo.svelte';");
    expect(loader).toContain('<Logo {size} />');
    expect(loader).toContain('role="status"');
    expect(loader).toContain('aria-live="polite"');
    expect(loader).toContain('<span class="sr-only">Загрузка…</span>');
  });

  it('держит кольцо шире знака, чтобы углы не наезжали на дугу', () => {
    expect(loader).toContain('width: calc(var(--mark-size) * 2.05);');
    expect(loader).toContain('stroke-dasharray: 66 224;');
  });

  it('прячет лоадер до истечения задержки', () => {
    expect(loader).toContain('class:is-hidden={delay > 0 && !ready}');
    expect(loader).toContain('const timer = setTimeout(() => (ready = true), delay);');
  });

  it('уважает prefers-reduced-motion', () => {
    expect(loader).toContain('@media (prefers-reduced-motion: reduce)');
    expect(loader).toContain('animation: none;');
  });
});

describe('загрузка на уровне приложения', () => {
  it('на старте показывает лоадер с названием системы', () => {
    expect(app).toContain("import LogoLoader from './lib/components/ui/LogoLoader.svelte';");
    expect(app).toContain('<LogoLoader size={44} label="Загружаем CRM7…" />');
    expect(app).not.toContain('<Spinner size={28} />');
  });

  it('при ленивой загрузке раздела показывает лоадер с задержкой', () => {
    expect(lazyView).toContain('<LogoLoader size={36} delay={120} label="Загружаем раздел…" />');
    expect(lazyView).toContain('min-height: 45vh;');
  });

  it('на карточках и списках вместо голого кружка — брендовый лоадер', () => {
    for (const source of [requestCard, clientCard, reports, chat]) {
      expect(source).toContain('<LogoLoader size={30} label="Загружаем данные…" />');
    }
  });
});

describe('заставка до загрузки бандла', () => {
  it('рисует знак с кольцом прямо в index.html', () => {
    expect(indexHtml).toContain('id="boot-splash"');
    expect(indexHtml).toContain('class="splash-ring"');
    expect(indexHtml).toContain('d="M23 21h18L30 38"');
    expect(indexHtml).toContain('Загружаем CRM7…');
  });

  it('применяет сохранённую тему до первой отрисовки', () => {
    expect(indexHtml).toContain("localStorage.getItem('crm.theme') === 'dark' ? 'dark' : 'light'");
  });

  it('убирает заставку после монтирования приложения', () => {
    expect(mainTs).toContain("document.getElementById('boot-splash')");
    expect(mainTs).toContain("splash.classList.add('is-hidden')");
    expect(mainTs).toContain('splash.remove()');
  });
});
