import { act, render, screen } from '@testing-library/react';
import { useTheme } from '@openuidev/react-ui/ThemeProvider';
import { beforeEach, describe, expect, it } from 'vitest';
import { toneChartPalettes } from '@/lib/tones';
import {
  useWorkspaceViewStore,
  workspaceViewDefaults,
} from '@/stores/workspace-view-store';
import { OpenUIToneTheme } from './openui-tone-theme';

function PaletteProbe() {
  const { theme, mode } = useTheme();
  return (
    <output data-mode={mode}>
      {JSON.stringify(theme.defaultChartPalette ?? null)}
    </output>
  );
}

describe('OpenUIToneTheme', () => {
  beforeEach(() => {
    useWorkspaceViewStore.setState({ ...workspaceViewDefaults, ready: true });
  });

  it('swaps in the tone chart palette and keeps the inherited mode', () => {
    render(
      <OpenUIToneTheme>
        <PaletteProbe />
      </OpenUIToneTheme>,
    );
    const probe = screen.getByRole('status');
    expect(probe).toHaveTextContent('null');

    act(() => useWorkspaceViewStore.setState({ tone: 'warm' }));
    expect(probe).toHaveTextContent(JSON.stringify(toneChartPalettes.warm));
    expect(probe).toHaveAttribute('data-mode', 'light');

    act(() => useWorkspaceViewStore.setState({ tone: 'cool' }));
    expect(probe).toHaveTextContent('null');
  });
});
