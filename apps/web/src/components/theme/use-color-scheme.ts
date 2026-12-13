'use client';

import { useSyncExternalStore } from 'react';
import type { ThemePreference } from '@/stores/workspace-view-store';

const DARK_MEDIA_QUERY = '(prefers-color-scheme: dark)';

function subscribe(callback: () => void) {
  const query = window.matchMedia(DARK_MEDIA_QUERY);
  query.addEventListener('change', callback);
  return () => query.removeEventListener('change', callback);
}

function prefersDark() {
  return window.matchMedia(DARK_MEDIA_QUERY).matches;
}

export function useColorScheme(preference: ThemePreference): 'light' | 'dark' {
  const systemDark = useSyncExternalStore(subscribe, prefersDark, () => false);
  return preference === 'system' ? (systemDark ? 'dark' : 'light') : preference;
}
