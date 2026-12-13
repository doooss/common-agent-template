// 이 앱의 서버(src/app/api/ag-ui)와 클라이언트(src/lib/agui-client.ts)가 AG-UI 위에서 함께 쓰는 약속.
import type { PendingApproval } from '@/types/chat';

/**
 * CUSTOM 이벤트 — 이미 보낸 텍스트를 무른다. value: `{ text }`.
 * 다시 시도한 모델 턴(apps/api 의 turn.started attempt > 1)은 앞선 시도의 텍스트가 무효다.
 * 클라이언트는 응답이 이 텍스트로 끝나면 그만큼 지운다.
 */
export const TEXT_RETRACT_EVENT = 'text.retract';

/** RUN_FINISHED outcome 의 interrupt — 도구 호출 승인 */
export const TOOL_APPROVAL_REASON = 'tool_approval';

/** 승인에 답한 호출이 보여 줄 결과 — 실제 결과는 이어 간 run 이 보낸다 */
export const APPROVAL_RESULT = {
  approved: '승인했습니다. 다음 응답에서 실행합니다.',
  denied: '거부했습니다.',
} as const;

export interface ApprovalInterrupt {
  id: string;
  reason: typeof TOOL_APPROVAL_REASON;
  message: string;
  toolCallId: string;
  metadata: {
    tool: string;
    input: Record<string, unknown>;
    permission: PendingApproval['permission'];
  };
}

export function approvalInterrupt(
  approval: PendingApproval,
): ApprovalInterrupt {
  return {
    id: approval.id,
    reason: TOOL_APPROVAL_REASON,
    message: approval.reason,
    toolCallId: approval.id,
    metadata: {
      tool: approval.tool,
      input: approval.input,
      permission: approval.permission,
    },
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** 받은 interrupt → 승인 요청. 도구 승인이 아니거나 모양이 다르면 null */
export function approvalFromInterrupt(raw: unknown): PendingApproval | null {
  if (!isRecord(raw) || raw.reason !== TOOL_APPROVAL_REASON) return null;
  if (typeof raw.id !== 'string' || !raw.id) return null;
  const metadata = isRecord(raw.metadata) ? raw.metadata : {};
  return {
    id: raw.id,
    tool: typeof metadata.tool === 'string' ? metadata.tool : 'tool',
    input: isRecord(metadata.input) ? metadata.input : {},
    reason: typeof raw.message === 'string' ? raw.message : '',
    permission: metadata.permission === 'human_only' ? 'human_only' : 'ask',
  };
}

/** 승인 답 — RunAgentInput.resume 의 payload */
export interface ApprovalAnswer {
  approved: boolean;
}

export function isApproved(entry: {
  status: 'resolved' | 'cancelled';
  payload?: unknown;
}): boolean {
  return (
    entry.status === 'resolved' &&
    isRecord(entry.payload) &&
    entry.payload.approved === true
  );
}
