import { describe, expect, it } from 'vitest';
import { applyWorkspaceColors, darkThemes, isDarkThemeId } from './dark-themes';

describe('dark-themes', () => {
  it('applies dracula palette tokens to CSSStyleDeclaration', () => {
    const style = document.documentElement.style;
    applyWorkspaceColors(style, 'dracula', 'default');

    expect(style.getPropertyValue('--color-background')).toBe(
      darkThemes.dracula.colors.background,
    );
    expect(style.getPropertyValue('--agent-action')).toBe(
      darkThemes.dracula.colors.accent,
    );
    expect(style.getPropertyValue('--agent-action-foreground')).toBe('#000000');
  });

  it('clears custom palette tokens when returning to default', () => {
    const style = document.documentElement.style;
    applyWorkspaceColors(style, 'tokyo-night', '#1d4ed8');
    applyWorkspaceColors(style, 'default', 'default');

    expect(style.getPropertyValue('--color-background')).toBe('');
    expect(style.getPropertyValue('--agent-action')).toBe('');
  });

  it('rejects inherited object keys as theme ids', () => {
    expect(isDarkThemeId('toString')).toBe(false);
    expect(isDarkThemeId('__proto__')).toBe(false);
    expect(isDarkThemeId('dracula')).toBe(true);
  });
});
