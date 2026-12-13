import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { ChatMessage } from '@/types/chat';

vi.mock('./openui-block', () => ({
  OpenUIBlock: (props: { isStreaming: boolean; interrupted?: boolean }) => (
    <div
      data-testid="openui"
      data-streaming={String(props.isStreaming)}
      data-interrupted={String(Boolean(props.interrupted))}
    />
  ),
}));

import { MessageItem } from './message-item';

const assistant = (over: Partial<ChatMessage>): ChatMessage => ({
  id: 'a1',
  role: 'assistant',
  content: '',
  parts: [],
  createdAt: '2026-01-01T00:00:00.000Z',
  ...over,
});

describe('MessageItem', () => {
  it('offers regenerate for a finished answer that only called tools', () => {
    render(
      <MessageItem
        message={assistant({
          parts: [
            {
              id: 'p',
              type: 'tool',
              toolCall: {
                id: 't',
                name: 'lookup',
                rawArgs: '',
                status: 'completed',
              },
            },
          ],
        })}
        canRegenerate
        onRegenerate={() => undefined}
      />,
    );
    expect(screen.getByLabelText('응답 다시 생성')).toBeInTheDocument();
  });

  it('renders an OpenUI block cut off by stop as interrupted, not complete', () => {
    const text = '요약\n```openui\nroot = Card([h])\nh = CardHea';
    render(
      <MessageItem
        message={assistant({
          content: text,
          parts: [{ id: 'p', type: 'text', content: text }],
          error: '응답 생성을 중단했습니다.',
        })}
      />,
    );
    const block = screen.getByTestId('openui');
    expect(block.dataset.interrupted).toBe('true');
    expect(block.dataset.streaming).toBe('false');
  });

  it('holds a short streaming text behind the generating indicator', () => {
    render(
      <MessageItem
        message={assistant({
          isStreaming: true,
          content: '확인해 볼게요.',
          parts: [{ id: 'p', type: 'text', content: '확인해 볼게요.' }],
        })}
      />,
    );
    expect(screen.queryByText('확인해 볼게요.')).toBeNull();
    expect(screen.getByRole('status')).toHaveTextContent('생각하는 중');
  });

  it('renders narration followed by a tool call as a quiet line', () => {
    const { container } = render(
      <MessageItem
        message={assistant({
          content: '확인해 볼게요.찾았습니다.',
          parts: [
            { id: 'p', type: 'text', content: '확인해 볼게요.' },
            {
              id: 't',
              type: 'tool',
              toolCall: {
                id: 'c',
                name: 'lookup',
                rawArgs: '',
                status: 'completed',
              },
            },
            { id: 'q', type: 'text', content: '찾았습니다.' },
          ],
        })}
      />,
    );
    expect(container.querySelector('[data-narration]')).toHaveTextContent(
      '확인해 볼게요.',
    );
  });
});
