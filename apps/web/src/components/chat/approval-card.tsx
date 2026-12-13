'use client';

import { useState } from 'react';
import { ShieldAlert } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import type { PendingApproval } from '@/types/chat';

interface ApprovalCardProps {
  approvals: PendingApproval[];
  /** 다른 응답을 받는 중이면 답을 보낼 수 없다 */
  disabled?: boolean;
  onSubmit: (answers: Record<string, boolean>) => void;
}

/**
 * 에이전트가 도구 실행 전에 묻는 승인 — 서버 에이전트(apps/api)의 도구 정책이 정한다.
 * 한 번에 온 요청은 한꺼번에 답한다(답하지 않은 호출은 서버가 거부로 본다).
 */
export function ApprovalCard({
  approvals,
  disabled = false,
  onSubmit,
}: ApprovalCardProps) {
  const [answers, setAnswers] = useState<Record<string, boolean>>({});
  const single = approvals.length === 1 ? approvals[0] : undefined;
  const complete = approvals.every((approval) => approval.id in answers);

  return (
    <section
      aria-label="도구 실행 승인 요청"
      className="border-status-warning/40 bg-status-warning/5 rounded-card space-y-3 border px-3 py-3"
    >
      <div className="text-status-warning flex items-center gap-2">
        <ShieldAlert className="size-4 shrink-0" aria-hidden="true" />
        <h3 className="text-body font-medium">
          {single
            ? '이 도구를 실행할까요?'
            : `도구 ${approvals.length}개 실행 승인이 필요합니다`}
        </h3>
      </div>

      <ul className="space-y-3">
        {approvals.map((approval) => {
          const answer = answers[approval.id];
          return (
            <li key={approval.id} className="min-w-0 space-y-1.5">
              <p className="text-body flex flex-wrap items-center gap-2">
                <span className="font-mono wrap-anywhere">{approval.tool}</span>
                {approval.permission === 'human_only' && (
                  <Badge variant="warning">사람만 허가</Badge>
                )}
              </p>
              {approval.reason && (
                <p className="text-muted-foreground text-meta wrap-anywhere">
                  {approval.reason}
                </p>
              )}
              {Object.keys(approval.input).length > 0 && (
                <pre className="bg-muted text-meta max-h-40 overflow-auto rounded-md px-2 py-1.5 font-mono whitespace-pre-wrap">
                  {JSON.stringify(approval.input, null, 2)}
                </pre>
              )}
              {!single && (
                <div
                  role="group"
                  aria-label={`${approval.tool} 승인 여부`}
                  className="flex gap-2"
                >
                  <Button
                    type="button"
                    size="compact"
                    variant={answer === true ? 'default' : 'outline'}
                    aria-pressed={answer === true}
                    disabled={disabled}
                    onClick={() =>
                      setAnswers((prev) => ({ ...prev, [approval.id]: true }))
                    }
                  >
                    승인
                  </Button>
                  <Button
                    type="button"
                    size="compact"
                    variant={answer === false ? 'secondary' : 'outline'}
                    aria-pressed={answer === false}
                    disabled={disabled}
                    onClick={() =>
                      setAnswers((prev) => ({ ...prev, [approval.id]: false }))
                    }
                  >
                    거부
                  </Button>
                </div>
              )}
            </li>
          );
        })}
      </ul>

      <div className="flex flex-wrap items-center gap-2">
        {single ? (
          <>
            <Button
              type="button"
              size="sm"
              disabled={disabled}
              onClick={() => onSubmit({ [single.id]: true })}
            >
              승인
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={disabled}
              onClick={() => onSubmit({ [single.id]: false })}
            >
              거부
            </Button>
          </>
        ) : (
          <Button
            type="button"
            size="sm"
            disabled={disabled || !complete}
            onClick={() => onSubmit(answers)}
          >
            답 보내기
          </Button>
        )}
        <span className="text-muted-foreground text-meta">
          새 메시지를 보내면 거부로 답합니다.
        </span>
      </div>
    </section>
  );
}
