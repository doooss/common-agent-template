'use client';

import { useMemo, type ReactNode } from 'react';
import { ThemeContext, useTheme } from '@openuidev/react-ui/ThemeProvider';
import { toneChartPalettes } from '@/lib/tones';
import { useWorkspaceViewStore } from '@/stores/workspace-view-store';

/**
 * Gives OpenUI charts the tone's series colors.
 *
 * OpenUI's ThemeProvider would also inject every `--openui-*` variable into the
 * page and override the token bridge in globals.css, so only the theme context
 * is supplied: the inherited theme, mode and portal class with the chart
 * palette swapped in.
 */
export function OpenUIToneTheme({ children }: { children: ReactNode }) {
  const tone = useWorkspaceViewStore((state) => state.tone);
  const inherited = useTheme();
  const palette = toneChartPalettes[tone];
  const value = useMemo(
    () =>
      palette
        ? {
            ...inherited,
            theme: { ...inherited.theme, defaultChartPalette: [...palette] },
          }
        : inherited,
    [inherited, palette],
  );
  return (
    <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>
  );
}
