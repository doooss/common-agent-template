'use client';

import { useEffect } from 'react';
import {
  initializeWorkspaceView,
  useWorkspaceViewStore,
} from '@/stores/workspace-view-store';
import { applyWorkspaceColors } from '@/lib/dark-themes';
import { useColorScheme } from './use-color-scheme';
import { WORKSPACE_CSS_CACHE_KEY } from './theme-script';

function fontStack(value: string, fallback: string) {
  if (value === 'app') return fallback;
  if (value === 'systemSans') return 'var(--agent-system-sans)';
  if (value === 'systemSerif')
    return 'ui-serif, Georgia, "AppleMyungjo", Batang, serif';
  return `${JSON.stringify(value)}, ${fallback}`;
}

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const theme = useWorkspaceViewStore((state) => state.theme);
  const colorScheme = useColorScheme(theme);
  const tone = useWorkspaceViewStore((state) => state.tone);
  const darkTheme = useWorkspaceViewStore((state) => state.darkTheme);
  const accent = useWorkspaceViewStore((state) => state.accent);
  const uiScale = useWorkspaceViewStore((state) => state.uiScale);
  const uiFont = useWorkspaceViewStore((state) => state.uiFont);
  const baseSize = useWorkspaceViewStore((state) => state.baseSize);
  const lineHeight = useWorkspaceViewStore((state) => state.chatLineHeight);
  const roomWidth = useWorkspaceViewStore((state) => state.roomWidth);
  const density = useWorkspaceViewStore((state) => state.density);
  const readingWidth = useWorkspaceViewStore((state) => state.readingWidth);
  const readingFullWidth = useWorkspaceViewStore(
    (state) => state.readingFullWidth,
  );
  // 저장값을 읽기 전 기본값으로 칠하면 부트 스크립트가 적용한 테마를 덮어 깜빡인다
  const ready = useWorkspaceViewStore((state) => state.ready);

  useEffect(() => {
    initializeWorkspaceView();
  }, []);

  useEffect(() => {
    if (!ready) return;
    const root = document.documentElement;
    root.classList.remove('light', 'dark');
    root.classList.add(colorScheme);
    root.dataset.openuiTheme = colorScheme;
    root.dataset.tone = tone;
    root.style.colorScheme = colorScheme;
    applyWorkspaceColors(
      root.style,
      colorScheme === 'dark' ? darkTheme : 'default',
      accent,
    );
  }, [ready, colorScheme, tone, darkTheme, accent]);

  useEffect(() => {
    if (!ready) return;
    const root = document.documentElement;
    root.style.setProperty('--agent-ui-scale', `${uiScale}%`);
    root.style.setProperty(
      '--agent-body-font',
      fontStack(uiFont, 'var(--font-body)'),
    );
    root.style.setProperty('--agent-base-size', `${baseSize / 16}rem`);
    root.style.setProperty(
      '--agent-chat-line-height',
      String(lineHeight / 100),
    );
    root.style.setProperty('--agent-room-width', `${roomWidth / 16}rem`);
    root.style.setProperty('--agent-room-row', `${density / 16}rem`);
    root.style.setProperty(
      '--agent-reading-width',
      readingFullWidth ? '100%' : `${readingWidth / 16}rem`,
    );
  }, [
    uiScale,
    uiFont,
    baseSize,
    lineHeight,
    roomWidth,
    density,
    readingWidth,
    readingFullWidth,
    ready,
  ]);

  // 적용한 레이아웃 변수를 저장 — 다음 방문 때 부트 스크립트가 첫 페인트 전에 복원한다(레이아웃 점프 방지).
  // 기본 accent 는 팔레트(라이트/다크)에 따라 바뀌므로 사용자가 고른 accent 만 저장한다.
  useEffect(() => {
    if (!ready) return;
    const style = document.documentElement.style;
    const vars: Record<string, string> = {};
    for (let i = 0; i < style.length; i += 1) {
      const name = style.item(i);
      if (!name.startsWith('--agent-') || name.startsWith('--agent-syntax'))
        continue;
      if (accent === 'default' && name.startsWith('--agent-action')) continue;
      vars[name] = style.getPropertyValue(name);
    }
    try {
      window.localStorage.setItem(
        WORKSPACE_CSS_CACHE_KEY,
        JSON.stringify(vars),
      );
    } catch {
      // 저장 불가 — 다음 방문에 hydrate 후 적용될 뿐
    }
  }, [
    ready,
    colorScheme,
    darkTheme,
    accent,
    uiScale,
    uiFont,
    baseSize,
    lineHeight,
    roomWidth,
    density,
    readingWidth,
    readingFullWidth,
  ]);

  return <>{children}</>;
}
