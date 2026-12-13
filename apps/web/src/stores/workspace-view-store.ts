'use client';

import { create } from 'zustand';
import { WORKSPACE_VIEW_STORAGE_KEY } from '@/components/theme/theme-script';
import { isDarkThemeId, type DarkThemeId } from '@/lib/dark-themes';
import { DEFAULT_TONE, isToneId, type ToneId } from '@/lib/tones';

export type ThemePreference = 'light' | 'dark' | 'system';
export type BuiltinFontPreference = 'app' | 'systemSans' | 'systemSerif';

export interface WorkspaceView {
  theme: ThemePreference;
  tone: ToneId;
  darkTheme: DarkThemeId;
  accent: string;
  uiScale: number;
  uiFont: string;
  baseSize: number;
  chatLineHeight: number;
  readingWidth: number;
  readingFullWidth: boolean;
  roomWidth: number;
  density: number;
  sidebarCollapsed: boolean;
  aguiUrl: string;
}

const FALLBACK_AGUI_URL = '/api/ag-ui';

/** Allows single-slash relative paths or http(s) URLs without embedded credentials. */
export function isValidAguiUrl(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  if (
    !trimmed ||
    trimmed.length > 2048 ||
    /[\u0000-\u001f\u007f\s]/.test(trimmed)
  )
    return false;
  if (/^\/(?![/\\]|%5[cC]|%2[fF])/.test(trimmed)) return true;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:')
      return false;
    if (parsed.username || parsed.password) return false;
    return true;
  } catch {
    return false;
  }
}

export const DEFAULT_AGUI_URL = isValidAguiUrl(process.env.NEXT_PUBLIC_AGUI_URL)
  ? process.env.NEXT_PUBLIC_AGUI_URL.trim()
  : FALLBACK_AGUI_URL;

/** Matches Pooka's single-base typography and workspace layout defaults. */
export const workspaceViewDefaults: WorkspaceView = {
  theme: 'system',
  tone: DEFAULT_TONE,
  darkTheme: 'default',
  accent: 'default',
  uiScale: 100,
  uiFont: 'app',
  baseSize: 12,
  chatLineHeight: 145,
  readingWidth: 960,
  readingFullWidth: false,
  roomWidth: 240,
  density: 32,
  sidebarCollapsed: false,
  aguiUrl: DEFAULT_AGUI_URL,
};

export const workspaceViewRanges = {
  uiScale: { min: 70, max: 200, step: 1 },
  baseSize: { min: 11, max: 20, step: 1 },
  chatLineHeight: { min: 110, max: 220, step: 5 },
  readingWidth: { min: 480, max: 1440, step: 1 },
  roomWidth: { min: 160, max: 420, step: 1 },
  density: { min: 24, max: 64, step: 1 },
} as const;

const STORAGE_KEY = WORKSPACE_VIEW_STORAGE_KEY;

function clamp(
  value: unknown,
  fallback: number,
  min: number,
  max: number,
): number {
  const parsed = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.max(min, Math.min(max, Math.round(parsed)));
}

function isHexColor(value: unknown): value is string {
  return typeof value === 'string' && /^#[0-9a-fA-F]{6}$/.test(value);
}

/** Validates a built-in font preset or a safe local font family name (no CSS/control chars). */
export function isWorkspaceFont(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 80) return false;
  if (
    trimmed === 'app' ||
    trimmed === 'systemSans' ||
    trimmed === 'systemSerif'
  )
    return true;
  if (/[\u0000-\u001f\u007f]/.test(trimmed)) return false;
  return /^[^;{}"'\\<>]+$/.test(trimmed);
}

export function sanitizeWorkspaceView(raw: unknown): WorkspaceView {
  const input =
    raw && typeof raw === 'object' && !Array.isArray(raw)
      ? (raw as Record<string, unknown>)
      : {};
  const theme: ThemePreference =
    input.theme === 'light' ||
    input.theme === 'dark' ||
    input.theme === 'system'
      ? input.theme
      : workspaceViewDefaults.theme;
  const uiFont = isWorkspaceFont(input.uiFont)
    ? input.uiFont.trim()
    : workspaceViewDefaults.uiFont;
  const accent =
    input.accent === 'default' || isHexColor(input.accent)
      ? input.accent
      : workspaceViewDefaults.accent;
  const aguiUrl = isValidAguiUrl(input.aguiUrl)
    ? input.aguiUrl.trim()
    : DEFAULT_AGUI_URL;

  return {
    theme,
    tone: isToneId(input.tone) ? input.tone : workspaceViewDefaults.tone,
    darkTheme: isDarkThemeId(input.darkTheme)
      ? input.darkTheme
      : workspaceViewDefaults.darkTheme,
    accent,
    uiScale: clamp(
      input.uiScale,
      workspaceViewDefaults.uiScale,
      workspaceViewRanges.uiScale.min,
      workspaceViewRanges.uiScale.max,
    ),
    uiFont,
    baseSize: clamp(
      input.baseSize,
      workspaceViewDefaults.baseSize,
      workspaceViewRanges.baseSize.min,
      workspaceViewRanges.baseSize.max,
    ),
    chatLineHeight: clamp(
      input.chatLineHeight,
      workspaceViewDefaults.chatLineHeight,
      workspaceViewRanges.chatLineHeight.min,
      workspaceViewRanges.chatLineHeight.max,
    ),
    readingWidth: clamp(
      input.readingWidth,
      workspaceViewDefaults.readingWidth,
      workspaceViewRanges.readingWidth.min,
      workspaceViewRanges.readingWidth.max,
    ),
    readingFullWidth:
      typeof input.readingFullWidth === 'boolean'
        ? input.readingFullWidth
        : workspaceViewDefaults.readingFullWidth,
    roomWidth: clamp(
      input.roomWidth,
      workspaceViewDefaults.roomWidth,
      workspaceViewRanges.roomWidth.min,
      workspaceViewRanges.roomWidth.max,
    ),
    density: clamp(
      input.density,
      workspaceViewDefaults.density,
      workspaceViewRanges.density.min,
      workspaceViewRanges.density.max,
    ),
    sidebarCollapsed:
      typeof input.sidebarCollapsed === 'boolean'
        ? input.sidebarCollapsed
        : workspaceViewDefaults.sidebarCollapsed,
    aguiUrl,
  };
}

interface WorkspaceViewState extends WorkspaceView {
  ready: boolean;
  setView: (change: Partial<WorkspaceView>) => void;
}

let initialized = false;

export function initializeWorkspaceView(): void {
  if (typeof window === 'undefined' || initialized) return;
  initialized = true;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = sanitizeWorkspaceView(JSON.parse(raw));
      useWorkspaceViewStore.setState({ ...parsed, ready: true });
    } else {
      useWorkspaceViewStore.setState({ ready: true });
    }
  } catch {
    useWorkspaceViewStore.setState({ ...workspaceViewDefaults, ready: true });
  }

  window.addEventListener('storage', (event) => {
    if (event.key !== STORAGE_KEY) return;
    try {
      const parsed = event.newValue
        ? sanitizeWorkspaceView(JSON.parse(event.newValue))
        : workspaceViewDefaults;
      useWorkspaceViewStore.setState({ ...parsed, ready: true });
    } catch {
      // Ignore malformed cross-tab data.
    }
  });
}

export const useWorkspaceViewStore = create<WorkspaceViewState>((set, get) => ({
  ...workspaceViewDefaults,
  ready: false,
  setView(change) {
    if (!initialized && typeof window !== 'undefined') {
      initializeWorkspaceView();
    }
    const next = sanitizeWorkspaceView({ ...get(), ...change });
    set({ ...next, ready: true });
    if (typeof window !== 'undefined') {
      try {
        window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
      } catch {
        // Ignore storage quota or private-mode restrictions.
      }
    }
  },
}));
