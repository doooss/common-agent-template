import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { ChatInput } from './chat-input';
import {
  loadDraft,
  NEW_CONVERSATION_DRAFT,
  saveDraft,
} from '@/lib/composer-draft';

function setup(draftKey: string, isStreaming = false) {
  const onSend = vi.fn();
  const onNewChat = vi.fn();
  const props = {
    onSend,
    onStop: vi.fn(),
    onNewChat,
    isStreaming,
  };
  const view = render(<ChatInput {...props} draftKey={draftKey} />);
  const switchTo = (key: string) =>
    view.rerender(<ChatInput {...props} draftKey={key} />);
  return { onSend, onNewChat, switchTo };
}

const input = () => screen.getByRole('combobox', { name: '메시지 입력' });

describe('ChatInput draft', () => {
  it('keeps an unsent draft per conversation across switches and remounts', async () => {
    const user = userEvent.setup();
    const { switchTo } = setup('a');
    await user.type(input(), '반쯤 쓴 글');

    switchTo('b');
    expect(input()).toHaveValue('');
    await user.type(input(), 'b 초안');

    switchTo('a');
    expect(input()).toHaveValue('반쯤 쓴 글');
    expect(loadDraft('b')).toBe('b 초안');
  });

  it('restores a saved draft on mount', () => {
    saveDraft('a', '새로고침 전 글');
    setup('a');
    expect(input()).toHaveValue('새로고침 전 글');
  });

  it('clears the draft once the message is sent', async () => {
    const user = userEvent.setup();
    const { onSend } = setup('a');
    await user.type(input(), '보낼 글{Enter}');
    expect(onSend).toHaveBeenCalledWith('보낼 글');
    expect(input()).toHaveValue('');
    expect(loadDraft('a')).toBe('');
  });

  it('clears the draft when a slash command runs', async () => {
    const user = userEvent.setup();
    const { onNewChat } = setup('a');
    await user.type(input(), '/new{Enter}');
    expect(onNewChat).toHaveBeenCalled();
    expect(loadDraft('a')).toBe('');
  });

  it('saves typing after a key change only under the new key', async () => {
    const user = userEvent.setup();
    const { switchTo } = setup('a');
    await user.type(input(), 'a 글');
    // 다른 탭의 삭제처럼 클릭 없이 키가 바뀐다
    switchTo('b');
    await user.type(input(), 'b');
    expect(loadDraft('b')).toBe('b');
    expect(loadDraft('a')).toBe('a 글');
  });

  it('keeps a draft longer than 20k characters across a switch', async () => {
    const long = 'x'.repeat(25_000);
    saveDraft('b', long);
    const { switchTo } = setup('a');
    switchTo('b');
    switchTo('a');
    switchTo('b');
    expect(input()).toHaveValue(long);
  });

  it('clears the new-chat draft when its first message is sent', async () => {
    const user = userEvent.setup();
    const { onSend } = setup(NEW_CONVERSATION_DRAFT);
    await user.type(input(), '첫 메시지{Enter}');
    expect(onSend).toHaveBeenCalledWith('첫 메시지');
    expect(loadDraft(NEW_CONVERSATION_DRAFT)).toBe('');
  });

  it('keeps the draft when sending is blocked while streaming', async () => {
    const user = userEvent.setup();
    const { onSend } = setup('a', true);
    await user.type(input(), '대기 중{Enter}');
    expect(onSend).not.toHaveBeenCalled();
    expect(loadDraft('a')).toBe('대기 중');
  });
});
