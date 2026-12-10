'use client';

import { useState } from 'react';
import {
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Loader2,
  Wrench,
  XCircle,
} from 'lucide-react';
import { Card } from '@/components/ui/card';
import { humanizeTool, lineText } from '@/lib/humanize-tool';
import { cn } from '@/lib/utils';
import type { ChatToolCall } from '@/types/chat';

export function ToolCallCard({ toolCall }: { toolCall: ChatToolCall }) {
  const [expanded, setExpanded] = useState(false);
  const isRunning =
    toolCall.status === 'running' || toolCall.status === 'pending';
  const isError = toolCall.status === 'error';
  const line = humanizeTool(toolCall.name, toolCall.args);

  const argsText = toolCall.args
    ? JSON.stringify(toolCall.args, null, 2)
    : toolCall.rawArgs || '';

  return (
    <Card
      className={cn(
        'bg-muted/45 step-card-in relative overflow-hidden border',
        isRunning && 'border-brand/50',
        isError && 'border-status-danger/40',
      )}
    >
      <button
        type="button"
        aria-expanded={expanded}
        onClick={() => setExpanded((prev) => !prev)}
        className="hover:bg-foreground/[0.03] flex w-full cursor-pointer items-center justify-between gap-2 px-3 py-2 text-left transition-colors"
      >
        <div className="flex min-w-0 items-center gap-2">
          <Wrench
            className={cn(
              'size-3.5 shrink-0',
              isRunning ? 'text-brand animate-pulse' : 'text-muted-foreground',
            )}
            aria-hidden="true"
          />
          <span
            className="text-body truncate"
            title={`${lineText(line)} (${toolCall.name})`}
          >
            {line.pre}
            {line.obj && <strong className="font-medium">{line.obj}</strong>}
            {line.post}
          </span>
          <span className="text-muted-foreground text-meta">
            {isRunning ? '실행 중' : isError ? '오류' : '완료'}
          </span>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          {isRunning ? (
            <Loader2
              className="text-brand size-3.5 animate-spin"
              aria-hidden="true"
            />
          ) : isError ? (
            <XCircle
              className="text-status-danger size-3.5"
              aria-hidden="true"
            />
          ) : (
            <CheckCircle2
              className="text-status-success size-3.5"
              aria-hidden="true"
            />
          )}
          {expanded ? (
            <ChevronUp
              className="text-muted-foreground size-3.5"
              aria-hidden="true"
            />
          ) : (
            <ChevronDown
              className="text-muted-foreground size-3.5"
              aria-hidden="true"
            />
          )}
        </div>
      </button>

      {isRunning && (
        <div className="step-progress h-0.5 w-full" aria-hidden="true" />
      )}

      {expanded && (
        <div className="border-border space-y-2 border-t px-3 py-2.5">
          <p className="text-muted-foreground text-meta">
            도구 <code className="font-mono">{toolCall.name}</code>
          </p>
          {argsText && (
            <div>
              <p className="text-muted-foreground text-meta mb-1 font-medium">
                입력 인자
              </p>
              <pre className="bg-card text-body overflow-x-auto rounded-md border p-2 font-mono">
                {argsText}
              </pre>
            </div>
          )}
          {toolCall.result && (
            <div>
              <p className="text-muted-foreground text-meta mb-1 font-medium">
                실행 결과
              </p>
              <pre className="bg-card text-body max-h-56 overflow-auto rounded-md border p-2 font-mono">
                {toolCall.result}
              </pre>
            </div>
          )}
        </div>
      )}
    </Card>
  );
}
