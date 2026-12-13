'use client';

import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { CornerDownLeft, Send, Square } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { loadDraft, saveDraft } from '@/lib/composer-draft';
import { cn } from '@/lib/utils';
import styles from './conversation-layout.module.css';

interface SlashCommand {
  name: string;
  description: string;
  kind: 'prompt' | 'client';
  prompt?: string;
}

const SLASH_COMMANDS: readonly SlashCommand[] = [
  {
    name: 'dashboard',
    description: 'OpenUI KPI·차트 대시보드 생성',
    kind: 'prompt',
    prompt: '이번 달 서비스 지표 대시보드를 보여줘',
  },
  {
    name: 'form',
    description: 'OpenUI 인터랙티브 설정 폼 생성',
    kind: 'prompt',
    prompt: '에이전트 워크플로 설정 폼을 만들어줘',
  },
  {
    name: 'compare',
    description: 'AG-UI + OpenUI 비교표 생성',
    kind: 'prompt',
    prompt: 'AG-UI와 OpenUI 생성형 UI 장단점을 비교표로 정리해줘',
  },
  {
    name: 'new',
    description: '새 대화 시작',
    kind: 'client',
  },
];

interface ChatInputProps {
  onSend: (message: string) => void;
  onStop: () => void;
  onNewChat: () => void;
  isStreaming: boolean;
  /** 입력 초안을 저장할 대화 키 — 대화 id, 새 대화는 NEW_CONVERSATION_DRAFT */
  draftKey: string;
}

export function ChatInput({
  onSend,
  onStop,
  onNewChat,
  isStreaming,
  draftKey,
}: ChatInputProps) {
  // 글과 그 글이 속한 대화 키를 함께 둔다 — 키가 바뀐 직후의 입력이 다른 대화의 초안으로 저장되지 않게
  const [draft, setDraft] = useState({ key: draftKey, value: '' });
  if (draft.key !== draftKey) {
    // 대화가 바뀌면 렌더 중에 그 대화의 초안으로 맞춘다(첫 렌더 뒤에만 일어나므로 SSR 과 어긋나지 않는다)
    setDraft({ key: draftKey, value: loadDraft(draftKey) });
  }
  const value = draft.value;
  // 바꿀 때마다 그 대화의 초안으로 저장한다 — 탭이 닫혀도 남게
  const setValue = (next: string) => {
    setDraft({ key: draft.key, value: next });
    saveDraft(draft.key, next);
  };

  // 첫 마운트: 저장된 초안을 불러온다. SSR 과 첫 렌더가 어긋나지 않게 effect 에서 읽는다
  useEffect(() => {
    setDraft((current) => ({
      key: current.key,
      value: current.value || loadDraft(current.key),
    }));
  }, []);
  const [selectedIndex, setSelectedIndex] = useState(0);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const listboxId = useId();

  const showPalette =
    !isStreaming && value.startsWith('/') && !value.includes('\n');
  const filteredCommands = useMemo(() => {
    if (!showPalette) return [];
    const query = value.slice(1).toLowerCase().trim();
    return SLASH_COMMANDS.filter(
      (cmd) =>
        cmd.name.includes(query) ||
        cmd.description.toLowerCase().includes(query),
    );
  }, [showPalette, value]);

  const paletteOpen = showPalette && filteredCommands.length > 0;
  const activeOptionId = paletteOpen
    ? `${listboxId}-opt-${filteredCommands[selectedIndex]?.name ?? ''}`
    : undefined;

  useEffect(() => {
    setSelectedIndex(0);
  }, [filteredCommands.length, value]);

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 200)}px`;
  }, [value]);

  const executeCommand = (cmd: SlashCommand) => {
    if (isStreaming) return;
    setValue('');
    if (cmd.kind === 'client') {
      if (cmd.name === 'new') onNewChat();
      return;
    }
    if (cmd.prompt) onSend(cmd.prompt);
  };

  const submit = () => {
    if (isStreaming) return;
    if (paletteOpen && filteredCommands[selectedIndex]) {
      executeCommand(filteredCommands[selectedIndex]);
      return;
    }
    const trimmed = value.trim();
    if (!trimmed) return;
    onSend(trimmed);
    setValue('');
  };

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
      className={cn(styles.composer, 'rounded-card relative border p-2')}
    >
      {paletteOpen && (
        <div
          id={listboxId}
          role="listbox"
          aria-label="슬래시 명령"
          className="bg-popover text-popover-foreground shadow-menu rounded-card absolute right-0 bottom-full left-0 z-30 mb-2 overflow-hidden border p-1"
        >
          {filteredCommands.map((cmd, index) => (
            <button
              key={cmd.name}
              id={`${listboxId}-opt-${cmd.name}`}
              type="button"
              role="option"
              aria-selected={index === selectedIndex}
              onMouseEnter={() => setSelectedIndex(index)}
              onClick={() => executeCommand(cmd)}
              className={cn(
                'text-body flex w-full items-center justify-between gap-3 rounded-sm px-2.5 py-1.5 text-left',
                index === selectedIndex
                  ? 'bg-accent text-accent-foreground'
                  : 'hover:bg-muted',
              )}
            >
              <span className="font-mono font-medium">/{cmd.name}</span>
              <span className="text-muted-foreground text-meta truncate">
                {cmd.description}
              </span>
            </button>
          ))}
        </div>
      )}

      <div className="flex items-end gap-2">
        <textarea
          ref={textareaRef}
          role="combobox"
          aria-autocomplete="list"
          aria-expanded={paletteOpen}
          aria-controls={paletteOpen ? listboxId : undefined}
          aria-activedescendant={activeOptionId}
          aria-label="메시지 입력"
          value={value}
          onChange={(event) => setValue(event.target.value)}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing || event.keyCode === 229) return;
            if (paletteOpen) {
              if (event.key === 'ArrowDown') {
                event.preventDefault();
                setSelectedIndex(
                  (prev) => (prev + 1) % filteredCommands.length,
                );
                return;
              }
              if (event.key === 'ArrowUp') {
                event.preventDefault();
                setSelectedIndex(
                  (prev) =>
                    (prev - 1 + filteredCommands.length) %
                    filteredCommands.length,
                );
                return;
              }
              if (event.key === 'Escape') {
                event.preventDefault();
                setValue('');
                return;
              }
            }
            if (event.key === 'Enter' && !event.shiftKey) {
              event.preventDefault();
              submit();
            }
          }}
          placeholder="메시지를 입력하거나 / 로 OpenUI 명령을 실행하세요..."
          rows={1}
          className="text-composer-content placeholder:text-muted-foreground min-h-control flex-1 resize-none scrollbar-thin bg-transparent px-1 py-1.5 focus:outline-none"
        />

        <div className="flex shrink-0 items-center">
          {isStreaming ? (
            <Button
              type="button"
              size="icon"
              variant="default"
              onClick={onStop}
              title="생성 중지"
              aria-label="생성 중지"
            >
              <Square className="size-3.5 fill-current" aria-hidden="true" />
            </Button>
          ) : (
            <Button
              type="submit"
              size="icon"
              disabled={!value.trim()}
              title="전송 (Enter)"
              aria-label="메시지 전송"
            >
              <Send className="size-4" aria-hidden="true" />
            </Button>
          )}
        </div>
      </div>

      <div className="text-muted-foreground text-meta mt-1.5 flex items-center justify-between px-1">
        <span>
          <kbd className="font-mono">/</kbd> 명령어 ·{' '}
          <kbd className="font-mono">Shift+Enter</kbd> 줄바꿈
        </span>
        <span className="inline-flex items-center gap-1">
          <CornerDownLeft className="size-3" aria-hidden="true" />
          <span>전송</span>
        </span>
      </div>
    </form>
  );
}
