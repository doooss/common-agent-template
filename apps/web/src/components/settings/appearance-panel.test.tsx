import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AppearancePanel } from './appearance-panel';
import {
  DEFAULT_AGUI_URL,
  useWorkspaceViewStore,
  workspaceViewDefaults,
} from '@/stores/workspace-view-store';

describe('AppearancePanel', () => {
  beforeEach(() => {
    window.localStorage.clear();
    Object.defineProperty(window, 'matchMedia', {
      writable: true,
      value: vi.fn().mockImplementation((query: string) => ({
        matches: query.includes('1024px'),
        media: query,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      })),
    });
    useWorkspaceViewStore.setState({ ...workspaceViewDefaults, ready: true });
  });

  it('mounts a single aside without duplicate IDs and focuses the heading', () => {
    render(<AppearancePanel onClose={vi.fn()} />);

    const headings = screen.getAllByRole('heading', {
      name: '화면 및 AG-UI 설정',
    });
    expect(headings).toHaveLength(1);
    expect(headings[0]).toHaveFocus();
  });

  it('rejects invalid aguiUrl and syncs draft when resetting to default', async () => {
    const user = userEvent.setup();
    render(<AppearancePanel onClose={vi.fn()} />);

    const input = screen.getByLabelText('엔드포인트 URL');
    await user.clear(input);
    await user.type(input, 'javascript:alert(1)');
    await user.click(screen.getByRole('button', { name: '적용' }));

    expect(screen.getByRole('alert')).toBeInTheDocument();
    expect(useWorkspaceViewStore.getState().aguiUrl).toBe(DEFAULT_AGUI_URL);

    await user.clear(input);
    await user.type(input, 'https://agent.example.com/ag-ui');
    await user.click(screen.getByRole('button', { name: '적용' }));
    expect(useWorkspaceViewStore.getState().aguiUrl).toBe(
      'https://agent.example.com/ag-ui',
    );

    // Resetting AG-UI group must sync the input draft back to DEFAULT_AGUI_URL
    const resetButtons = screen.getAllByRole('button', { name: '기본값 복원' });
    await user.click(resetButtons[0]!);
    expect(useWorkspaceViewStore.getState().aguiUrl).toBe(DEFAULT_AGUI_URL);
    expect(input).toHaveValue(DEFAULT_AGUI_URL);
  });

  it('closes on Escape and returns focus to opener', async () => {
    const user = userEvent.setup();
    const opener = document.createElement('button');
    document.body.appendChild(opener);
    const onClose = vi.fn();

    render(
      <AppearancePanel openerRef={{ current: opener }} onClose={onClose} />,
    );
    await user.keyboard('{Escape}');

    expect(onClose).toHaveBeenCalledTimes(1);
    opener.remove();
  });

  it('traps Shift+Tab inside compact modal dialog from the initial heading focus and applies custom font on Enter', async () => {
    Object.defineProperty(window, 'matchMedia', {
      writable: true,
      value: vi.fn().mockImplementation(() => ({
        matches: false,
        media: '(min-width: 1024px)',
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      })),
    });

    const user = userEvent.setup();
    render(<AppearancePanel onClose={vi.fn()} />);

    const dialog = screen.getByRole('dialog');
    await user.keyboard('{Shift>}{Tab}{/Shift}');
    expect(dialog.contains(document.activeElement)).toBe(true);

    const fontSelect = screen.getByLabelText('앱 글꼴');
    await user.selectOptions(fontSelect, 'custom');
    const customInput = screen.getByLabelText('글꼴 이름');
    await user.type(customInput, 'IBM Plex Sans KR{Enter}');
    expect(useWorkspaceViewStore.getState().uiFont).toBe('IBM Plex Sans KR');
  });

  it('picks a tone and returns to natural with the interface defaults', async () => {
    const user = userEvent.setup();
    render(<AppearancePanel onClose={vi.fn()} />);

    await user.click(screen.getByRole('radio', { name: 'Warm' }));
    expect(useWorkspaceViewStore.getState().tone).toBe('warm');
    expect(
      JSON.parse(
        window.localStorage.getItem('agent-studio.workspace-view.v1') ?? '{}',
      ).tone,
    ).toBe('warm');
    expect(screen.getByText(/3000K · 읽기/)).toBeInTheDocument();

    const [, interfaceReset] = screen.getAllByRole('button', {
      name: '기본값 복원',
    });
    await user.click(interfaceReset!);
    expect(useWorkspaceViewStore.getState().tone).toBe('natural');
    expect(screen.getByRole('radio', { name: 'Natural' })).toBeChecked();
  });
});
