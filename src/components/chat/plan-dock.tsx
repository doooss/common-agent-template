'use client';

import { useId, useState } from 'react';
import {
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Circle,
  Loader2,
  X,
} from 'lucide-react';
import { planProgress } from '@/lib/agent-plan';
import { cn } from '@/lib/utils';
import type { PlanStep } from '@/types/chat';

// 입력창 위에 붙는 에이전트 계획 — 대화 기록은 그대로 두고, 입력하며 보는 자리에서 진행을 한눈에 본다.
// 접힘: 지금 단계 · "2/4" · 진행 막대. 펼침: 단계 목록. 모두 끝나면 스스로 접힌다.
// 닫기는 계획 내용 기준이라 같은 응답에서 단계가 바뀌어 새 계획이 오면 다시 보인다.
export function PlanDock({
  plan,
  running,
  onDismiss,
}: {
  plan: PlanStep[];
  /** 응답 생성 중 — 아니면 진행 중 단계도 멈춘 아이콘으로(중단 · 오류 뒤) */
  running: boolean;
  /** 닫은 뒤 포커스를 옮길 곳 — dock 이 사라지면 포커스가 body 로 떨어진다 */
  onDismiss?: () => void;
}) {
  const listId = useId();
  const [open, setOpen] = useState(false);
  const [dismissed, setDismissed] = useState<string | null>(null);
  const { done, total, allDone, current } = planProgress(plan);

  // 계획이 끝나는 순간 접는다 — 렌더 중에 맞춰 effect 한 번을 아낀다
  const [wasAllDone, setWasAllDone] = useState(allDone);
  if (allDone !== wasAllDone) {
    setWasAllDone(allDone);
    if (allDone) setOpen(false);
  }

  const signature = plan.map((s) => s.content).join('\u0000');
  if (!total || dismissed === signature) return null;
  const percent = Math.round((done / total) * 100);

  return (
    <div
      data-testid="plan-dock"
      className={cn(
        'bg-card rounded-card mb-2 overflow-hidden border',
        allDone && 'opacity-80',
      )}
    >
      <div className="flex items-center gap-1 pr-1">
        <button
          type="button"
          aria-expanded={open}
          aria-controls={open ? listId : undefined}
          onClick={() => setOpen((v) => !v)}
          className="hover:bg-foreground/[0.03] flex min-w-0 flex-1 items-center gap-2 px-3 py-1.5 text-left"
        >
          <span className="text-meta bg-muted text-muted-foreground shrink-0 rounded px-1.5 py-0.5 font-medium">
            {allDone ? '계획 완료' : '계획'}
          </span>
          {!open && (
            <span className="text-body min-w-0 flex-1 truncate">
              {allDone ? '모든 단계를 마쳤습니다' : current?.content}
            </span>
          )}
          {open && <span className="flex-1" />}
          <span className="text-muted-foreground text-meta shrink-0 tabular-nums">
            {done}/{total}
          </span>
          <span
            className="bg-muted h-1 w-12 shrink-0 overflow-hidden rounded-full"
            aria-hidden="true"
          >
            <span
              className="bg-brand block h-full transition-[width]"
              style={{ width: `${percent}%` }}
            />
          </span>
          {open ? (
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
        </button>
        <button
          type="button"
          onClick={() => {
            setDismissed(signature);
            onDismiss?.();
          }}
          aria-label="계획 닫기"
          className="text-muted-foreground hover:text-foreground rounded p-1"
        >
          <X className="size-3.5" aria-hidden="true" />
        </button>
      </div>
      {open && (
        <ol
          id={listId}
          className="max-h-[40vh] overflow-y-auto border-t px-3 py-2"
          aria-label="계획 단계"
        >
          {plan.map((step, index) => (
            <li
              key={`${index}-${step.content}`}
              className={cn(
                'text-body flex items-start gap-2 py-0.5',
                step.status === 'done' && 'text-muted-foreground line-through',
              )}
            >
              {step.status === 'done' ? (
                <CheckCircle2
                  className="text-status-success mt-0.5 size-3.5 shrink-0"
                  aria-hidden="true"
                />
              ) : step.status === 'in_progress' ? (
                <Loader2
                  className={cn(
                    'text-brand mt-0.5 size-3.5 shrink-0',
                    running && 'animate-spin',
                  )}
                  aria-hidden="true"
                />
              ) : (
                <Circle
                  className="text-muted-foreground mt-0.5 size-3.5 shrink-0"
                  aria-hidden="true"
                />
              )}
              <span className="sr-only">
                {step.status === 'done'
                  ? '완료: '
                  : step.status === 'in_progress'
                    ? running
                      ? '진행 중: '
                      : '중단: '
                    : '대기: '}
              </span>
              <span className="min-w-0 wrap-anywhere">{step.content}</span>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
