import { afterEach, describe, expect, it, vi } from 'vitest';
import { darkThemes } from '@/lib/dark-themes';
import {
  themeBootScript,
  WORKSPACE_CSS_CACHE_KEY,
  WORKSPACE_VIEW_STORAGE_KEY,
} from './theme-script';

const root = document.documentElement;
const run = () => new Function(themeBootScript())();

afterEach(() => {
  localStorage.clear();
  root.className = '';
  root.removeAttribute('style');
  delete root.dataset.openuiTheme;
  delete root.dataset.tone;
  vi.unstubAllGlobals();
});

describe('themeBootScript (runs before first paint)', () => {
  it('applies the saved dark theme class and its large-surface colors', () => {
    localStorage.setItem(
      WORKSPACE_VIEW_STORAGE_KEY,
      JSON.stringify({ theme: 'dark', darkTheme: 'dracula' }),
    );
    run();
    expect(root.classList.contains('dark')).toBe(true);
    expect(root.dataset.openuiTheme).toBe('dark');
    expect(root.style.colorScheme).toBe('dark');
    expect(root.style.getPropertyValue('--color-background')).toBe(
      darkThemes.dracula.colors.background,
    );
    expect(root.style.getPropertyValue('--color-sidebar')).toContain(
      darkThemes.dracula.colors.background,
    );
  });

  it('applies the saved tone, and natural for an unknown or missing one', () => {
    localStorage.setItem(
      WORKSPACE_VIEW_STORAGE_KEY,
      JSON.stringify({ theme: 'light', tone: 'warm' }),
    );
    run();
    expect(root.dataset.tone).toBe('warm');

    localStorage.setItem(
      WORKSPACE_VIEW_STORAGE_KEY,
      JSON.stringify({ theme: 'light', tone: 'toString' }),
    );
    run();
    expect(root.dataset.tone).toBe('natural');

    localStorage.clear();
    run();
    expect(root.dataset.tone).toBe('natural');
  });

  it('follows the system preference and skips dark palettes in light mode', () => {
    vi.stubGlobal('matchMedia', () => ({ matches: false }));
    localStorage.setItem(
      WORKSPACE_VIEW_STORAGE_KEY,
      JSON.stringify({ theme: 'system', darkTheme: 'dracula' }),
    );
    run();
    expect(root.classList.contains('light')).toBe(true);
    expect(root.style.getPropertyValue('--color-background')).toBe('');
  });

  it('never throws on corrupt storage', () => {
    localStorage.setItem(WORKSPACE_VIEW_STORAGE_KEY, '{nope');
    expect(run).not.toThrow();
  });

  it('restores cached layout variables before first paint, and only --agent-* ones', () => {
    localStorage.setItem(
      WORKSPACE_CSS_CACHE_KEY,
      JSON.stringify({
        '--agent-ui-scale': '150%',
        '--agent-room-width': '25rem',
        '--color-background': 'red',
        color: 'red',
      }),
    );
    run();
    expect(root.style.getPropertyValue('--agent-ui-scale')).toBe('150%');
    expect(root.style.getPropertyValue('--agent-room-width')).toBe('25rem');
    expect(root.style.getPropertyValue('--color-background')).toBe('');
    expect(root.style.color).toBe('');
  });
});
