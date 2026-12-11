import { darkThemes, presetSidebar } from '@/lib/dark-themes';
import { DEFAULT_TONE, tones } from '@/lib/tones';

// 'use client' 모듈의 상수는 서버 컴포넌트에서 값으로 import 되지 않으므로 여기 둔다.
export const WORKSPACE_VIEW_STORAGE_KEY = 'agent-studio.workspace-view.v1';
// ThemeProvider 가 마지막으로 적용한 `--agent-*` 레이아웃 변수(크기 · 폭 · 글꼴 · 사용자 accent) — 첫 페인트 복원용
export const WORKSPACE_CSS_CACHE_KEY = 'agent-studio.workspace-css.v1';

// 첫 페인트 전에 칠할 넓은 면적 토큰만 — 나머지는 ThemeProvider 가 hydrate 후 적용한다.
const BOOT_TOKENS = {
  '--color-background': 'background',
  '--color-foreground': 'foreground',
  '--color-card': 'surface',
  '--color-popover': 'popover',
  '--color-muted': 'muted',
  '--color-border': 'border',
} as const;

const palettes = Object.fromEntries(
  Object.entries(darkThemes).map(([id, theme]) => [
    id,
    {
      ...Object.fromEntries(
        Object.entries(BOOT_TOKENS).map(([property, role]) => [
          property,
          theme.colors[role],
        ]),
      ),
      '--color-sidebar': presetSidebar(theme.colors),
    },
  ]),
);

/** Inline <head> script: saved light/dark choice (and dark palette) before React hydrates. */
export function themeBootScript(): string {
  return `(function(){try{var v=JSON.parse(localStorage.getItem(${JSON.stringify(
    WORKSPACE_VIEW_STORAGE_KEY,
  )})||'{}')||{};var p=v.theme==='light'||v.theme==='dark'?v.theme:'system';var d=p==='dark'||(p==='system'&&window.matchMedia('(prefers-color-scheme: dark)').matches);var s=d?'dark':'light';var r=document.documentElement;r.classList.remove('light','dark');r.classList.add(s);r.dataset.openuiTheme=s;r.style.colorScheme=s;r.dataset.tone=Object.prototype.hasOwnProperty.call(${JSON.stringify(
    Object.fromEntries(Object.keys(tones).map((id) => [id, 1])),
  )},v.tone)?v.tone:${JSON.stringify(DEFAULT_TONE)};var P=${JSON.stringify(
    palettes,
  )};var c=d&&Object.prototype.hasOwnProperty.call(P,v.darkTheme)&&P[v.darkTheme];if(c){for(var k in c)r.style.setProperty(k,c[k]);}}catch(e){}try{var L=JSON.parse(localStorage.getItem(${JSON.stringify(
    WORKSPACE_CSS_CACHE_KEY,
  )})||'{}')||{};for(var n in L){if(/^--agent-[a-z-]+$/.test(n)&&typeof L[n]==='string')document.documentElement.style.setProperty(n,L[n]);}}catch(e){}})();`;
}
