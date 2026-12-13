import catalog from './dark-themes.json';

export const darkThemes = catalog;
export type DarkThemeId = 'default' | keyof typeof catalog;

export function isDarkThemeId(value: unknown): value is DarkThemeId {
  return (
    value === 'default' ||
    (typeof value === 'string' && Object.hasOwn(catalog, value))
  );
}

export function darkThemeColors(id: DarkThemeId) {
  return id === 'default' ? undefined : darkThemes[id].colors;
}

const colorTokens = {
  '--color-background': 'background',
  '--color-foreground': 'foreground',
  '--color-card': 'surface',
  '--color-card-foreground': 'foreground',
  '--color-popover': 'popover',
  '--color-popover-foreground': 'foreground',
  '--color-secondary': 'muted',
  '--color-secondary-foreground': 'foreground',
  '--color-muted': 'muted',
  '--color-muted-foreground': 'mutedForeground',
  '--color-accent': 'selection',
  '--color-accent-foreground': 'foreground',
  '--color-border': 'border',
  '--color-input': 'input',
  '--color-ring': 'focus',
  '--color-link': 'link',
  '--color-status-warning': 'warning',
  '--color-status-danger': 'danger',
  '--color-status-success': 'success',
  '--color-destructive': 'danger',
  '--color-chart': 'accent',
  '--agent-syntax-text': 'foreground',
  '--agent-syntax-comment': 'mutedForeground',
  '--agent-syntax-keyword': 'keyword',
  '--agent-syntax-string': 'string',
  '--agent-syntax-number': 'number',
  '--agent-syntax-function': 'function',
  '--agent-syntax-added': 'success',
  '--agent-syntax-removed': 'danger',
} as const;

function setColor(
  style: CSSStyleDeclaration,
  property: string,
  value?: string,
) {
  if (value) style.setProperty(property, value);
  else style.removeProperty(property);
}

function buttonForeground(hex: string) {
  const linear = [1, 3, 5].map((start) => {
    const channel = Number.parseInt(hex.slice(start, start + 2), 16) / 255;
    return channel <= 0.04045
      ? channel / 12.92
      : ((channel + 0.055) / 1.055) ** 2.4;
  });
  const luminance =
    linear[0]! * 0.2126 + linear[1]! * 0.7152 + linear[2]! * 0.0722;
  return luminance > 0.179 ? '#000000' : '#ffffff';
}

function statusTint(status: string, surface: string) {
  return `color-mix(in srgb, ${status} 10%, ${surface})`;
}

type PresetColors = (typeof catalog)[keyof typeof catalog]['colors'];

/** Presets have no sidebar color; derive it from their surfaces as the sidebar did before tones defined one. */
export function presetSidebar(
  colors: Pick<PresetColors, 'background' | 'muted'>,
) {
  return `color-mix(in oklab, ${colors.background}, ${colors.muted} 32%)`;
}

export function applyWorkspaceColors(
  style: CSSStyleDeclaration,
  id: DarkThemeId,
  accent: string,
) {
  const colors = darkThemeColors(id);
  for (const [property, role] of Object.entries(colorTokens)) {
    setColor(style, property, colors?.[role]);
  }
  setColor(style, '--color-sidebar', colors && presetSidebar(colors));
  setColor(style, '--color-sidebar-accent', colors?.selection);
  setColor(style, '--color-primary', colors?.link);
  setColor(
    style,
    '--color-primary-foreground',
    colors && buttonForeground(colors.link),
  );
  setColor(
    style,
    '--color-destructive-foreground',
    colors && buttonForeground(colors.danger),
  );
  setColor(
    style,
    '--agent-syntax-added-bg',
    colors && statusTint(colors.success, colors.muted),
  );
  setColor(
    style,
    '--agent-syntax-removed-bg',
    colors && statusTint(colors.danger, colors.muted),
  );

  const button = accent === 'default' ? colors?.accent : accent;
  const foreground = button && buttonForeground(button);
  const contrastEnd = foreground === '#ffffff' ? '#000000' : '#ffffff';
  setColor(style, '--agent-action', button);
  setColor(style, '--agent-action-foreground', foreground);
  setColor(
    style,
    '--agent-action-hover',
    button && `color-mix(in srgb, ${button} 88%, ${contrastEnd})`,
  );
  setColor(
    style,
    '--agent-action-border',
    accent !== 'default' ? 'var(--color-input)' : undefined,
  );
}
