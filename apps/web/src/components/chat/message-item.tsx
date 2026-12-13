'use client';

import { memo, useState } from 'react';
import { AlertCircle, RefreshCw, User } from 'lucide-react';
import { plainNarration, textPartMode } from '@/lib/stream-gate';
import { cn } from '@/lib/utils';
import { parseMessageSegments } from '@/lib/openui-detect';
import type { ChatMessage, ChatToolCall } from '@/types/chat';
import { MarkdownContent } from './markdown-content';
import { OpenUIBlock } from './openui-block';
import { ToolCallCard } from './tool-call-card';
import { CopyButton } from './copy-button';
import { ApprovalCard } from './approval-card';

function formatTimestamp(iso: string): string {
  const date = new Date(iso);
  if (!Number.isFinite(date.getTime())) return '';
  return date.toLocaleTimeString('ko-KR', {
    hour: '2-digit',
    minute: '2-digit',
  });
}

function ThinkingBlock({
  text,
  defaultOpen,
  isStreaming,
}: {
  text: string;
  defaultOpen: boolean;
  isStreaming: boolean;
}) {
  const [open, setOpen] = useState(defaultOpen);

  return (
    <details
      className="border-foreground/10 bg-muted/40 rounded-lg border px-3 py-2"
      open={open}
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary className="text-foreground/60 hover:text-foreground/85 text-meta flex cursor-pointer items-center gap-2 select-none">
        <span className="bg-foreground/35 inline-block h-1.5 w-1.5 rounded-full" />
        <span>Thinking</span>
        {isStreaming && (
          <span className="bg-brand inline-block h-1.5 w-1.5 animate-pulse rounded-full" />
        )}
      </summary>
      <pre className="text-foreground/70 text-meta mt-2 max-h-60 overflow-y-auto font-mono leading-relaxed whitespace-pre-wrap">
        {text}
      </pre>
    </details>
  );
}

function ToolGroup({ tools }: { tools: ChatToolCall[] }) {
  const running = tools.some(
    (t) => t.status === 'running' || t.status === 'pending',
  );
  const failed = tools.some((t) => t.status === 'error');
  const [open, setOpen] = useState(running);

  if (tools.length === 1 && tools[0]) {
    return <ToolCallCard toolCall={tools[0]} />;
  }

  return (
    <details
      className="min-w-0 space-y-1.5"
      open={open}
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary className="text-meta text-muted-foreground hover:text-foreground cursor-pointer rounded-md px-2 py-1">
        도구 호출 {tools.length}개
        {(running || failed) && (
          <span
            className={cn('ml-2', failed ? 'text-status-danger' : 'text-brand')}
          >
            {failed ? '오류' : '실행 중'}
          </span>
        )}
      </summary>
      <div className="space-y-1.5 pt-1">
        {tools.map((tool) => (
          <ToolCallCard key={tool.id} toolCall={tool} />
        ))}
      </div>
    </details>
  );
}

function AssistantTextPart({
  text,
  isStreaming,
  interrupted,
  onActionMessage,
}: {
  text: string;
  isStreaming: boolean;
  /** 중단 · 오류로 끝난 응답 — 닫히지 않은 OpenUI 블록을 완성본으로 엄격 렌더하지 않는다 */
  interrupted: boolean;
  onActionMessage?: (message: string) => void;
}) {
  const segments = parseMessageSegments(text, isStreaming || interrupted);

  return (
    <div className="text-chat-content min-w-0 space-y-2">
      {segments.map((segment, index) => {
        const isLast = index === segments.length - 1;
        if (segment.kind === 'openui') {
          return (
            <OpenUIBlock
              key={`openui-${index}`}
              code={segment.content}
              libraryKind={segment.libraryKind}
              isStreaming={isStreaming && !segment.complete}
              interrupted={interrupted && !segment.complete}
              onActionMessage={onActionMessage}
            />
          );
        }
        return (
          <div key={`md-${index}`} className="min-w-0">
            <MarkdownContent content={segment.content} />
            {isStreaming && isLast && (
              <span className="ml-1 inline-block h-3.5 w-1.5 animate-pulse rounded-full bg-current align-middle" />
            )}
          </div>
        );
      })}
    </div>
  );
}

interface MessageItemProps {
  message: ChatMessage;
  canRegenerate?: boolean;
  onRegenerate?: () => void;
  onActionMessage?: (message: string) => void;
  /** 승인 요청에 답할 수 있다(다른 응답을 받는 중이 아니다) */
  canAnswerApprovals?: boolean;
  onAnswerApprovals?: (
    messageId: string,
    answers: Record<string, boolean>,
  ) => void;
}

// 스트리밍 중에는 마지막 메시지만 바뀐다 — 나머지 메시지의 Markdown · OpenUI 재파싱을 막는다
export const MessageItem = memo(function MessageItem({
  message,
  canRegenerate,
  onRegenerate,
  onActionMessage,
  canAnswerApprovals,
  onAnswerApprovals,
}: MessageItemProps) {
  const isUser = message.role === 'user';
  const isStreaming = Boolean(message.isStreaming);
  const parts = message.parts;
  // 짧은 서술을 보류 중이면 그 자리(부분들 뒤)에 생성 중 표시를 둔다(stream-gate)
  const holding =
    !isUser &&
    isStreaming &&
    parts.some((_, index) => textPartMode(parts, index, true) === 'hold');
  const showPlaceholder =
    !isUser &&
    isStreaming &&
    ((parts.length === 0 && message.content.length === 0) || holding);
  const placeholder = (
    <div
      className="bg-muted inline-flex items-center gap-2 rounded-lg px-3 py-2"
      role="status"
      aria-live="polite"
    >
      <div className="flex gap-1" aria-hidden="true">
        <span className="bg-muted-foreground/50 h-1.5 w-1.5 animate-bounce rounded-full [animation-delay:0ms]" />
        <span className="bg-muted-foreground/50 h-1.5 w-1.5 animate-bounce rounded-full [animation-delay:150ms]" />
        <span className="bg-muted-foreground/50 h-1.5 w-1.5 animate-bounce rounded-full [animation-delay:300ms]" />
      </div>
      <span className="text-muted-foreground text-meta">생각하는 중...</span>
    </div>
  );
  const formattedTime = formatTimestamp(message.createdAt);
  const interrupted = !isStreaming && Boolean(message.error);

  return (
    <article
      className={cn(
        'group relative flex min-w-0 gap-2.5 py-3 sm:gap-3.5 sm:py-4',
        isUser && 'flex-row-reverse',
      )}
    >
      <span className="sr-only">{isUser ? '나' : '에이전트'}</span>

      {isUser && (
        <div className="bg-foreground text-background flex size-8 shrink-0 items-center justify-center rounded-full">
          <User className="size-4" aria-hidden="true" />
        </div>
      )}

      <div
        className={cn(
          'min-w-0 flex-1 space-y-2',
          isUser && 'flex max-w-[85%] flex-col items-end',
        )}
      >
        {isUser ? (
          <div className="text-chat-content bg-muted rounded-card min-w-0 px-3.5 py-2">
            <p className="wrap-anywhere whitespace-pre-wrap">
              {message.content}
            </p>
          </div>
        ) : (
          <>
            {showPlaceholder && !holding && placeholder}

            {parts.map((part, index) => {
              if (part.type === 'thinking' && part.content) {
                return (
                  <ThinkingBlock
                    key={part.id}
                    text={part.content}
                    defaultOpen={isStreaming && index === parts.length - 1}
                    isStreaming={isStreaming && index === parts.length - 1}
                  />
                );
              }
              if (part.type === 'tool') {
                const prev = parts[index - 1];
                if (prev?.type === 'tool') return null;
                const grouped: ChatToolCall[] = [];
                for (const next of parts.slice(index)) {
                  if (next.type !== 'tool') break;
                  grouped.push(next.toolCall);
                }
                return <ToolGroup key={part.id} tools={grouped} />;
              }
              if (part.type === 'text' && part.content) {
                const mode = textPartMode(parts, index, isStreaming);
                if (mode === 'hold') return null;
                if (mode === 'quiet')
                  return (
                    <p
                      key={part.id}
                      data-narration
                      className="text-muted-foreground text-meta px-0.5 wrap-anywhere"
                    >
                      {plainNarration(part.content)}
                    </p>
                  );
                return (
                  <AssistantTextPart
                    key={part.id}
                    text={part.content}
                    isStreaming={isStreaming && index === parts.length - 1}
                    interrupted={interrupted && index === parts.length - 1}
                    onActionMessage={onActionMessage}
                  />
                );
              }
              return null;
            })}

            {holding && placeholder}

            {!isStreaming &&
              message.approvals &&
              message.approvals.length > 0 &&
              onAnswerApprovals && (
                <ApprovalCard
                  // 새 요청이 오면 고른 답을 비운다
                  key={message.approvals.map((approval) => approval.id).join()}
                  approvals={message.approvals}
                  disabled={!canAnswerApprovals}
                  onSubmit={(answers) => onAnswerApprovals(message.id, answers)}
                />
              )}

            {message.error && (
              <div
                role="alert"
                className="border-status-danger/30 bg-status-danger/10 text-status-danger text-body rounded-card flex items-start gap-2 border px-3 py-2"
              >
                <AlertCircle
                  className="mt-0.5 size-4 shrink-0"
                  aria-hidden="true"
                />
                <span>{message.error}</span>
              </div>
            )}
          </>
        )}

        {/* 응답은 본문이 없어도(도구만 호출 · 빈 응답) 다시 생성할 수 있어야 한다 */}
        {!isStreaming && (!isUser || message.content) && (
          <div
            className={cn(
              'flex items-center gap-1.5',
              isUser && 'flex-row-reverse',
            )}
          >
            {formattedTime && (
              <time
                className="text-muted-foreground text-meta"
                dateTime={message.createdAt}
              >
                {formattedTime}
              </time>
            )}
            {message.content && (
              <CopyButton
                text={message.content}
                className="bg-muted/70 hover:bg-muted focus-visible:opacity-100 sm:opacity-0 sm:group-focus-within:opacity-100 sm:group-hover:opacity-100"
              />
            )}
            {!isUser && canRegenerate && onRegenerate && (
              <button
                type="button"
                onClick={onRegenerate}
                title="다시 생성"
                aria-label="응답 다시 생성"
                className="bg-muted/70 hover:bg-muted text-foreground/70 hover:text-foreground inline-flex h-6 w-6 items-center justify-center rounded-md transition-colors focus-visible:opacity-100 sm:opacity-0 sm:group-focus-within:opacity-100 sm:group-hover:opacity-100"
              >
                <RefreshCw className="size-3" aria-hidden="true" />
              </button>
            )}
          </div>
        )}
      </div>
    </article>
  );
});
