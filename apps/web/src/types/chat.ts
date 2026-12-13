export type MessageRole = 'user' | 'assistant';

export type ToolCallStatus = 'pending' | 'running' | 'completed' | 'error';

export interface ChatToolCall {
  id: string;
  name: string;
  rawArgs: string;
  args?: Record<string, unknown>;
  result?: string;
  status: ToolCallStatus;
}

export type MessagePart =
  | { id: string; type: 'thinking'; content: string }
  | { id: string; type: 'tool'; toolCall: ChatToolCall }
  | { id: string; type: 'text'; content: string };

export type PlanStepStatus = 'pending' | 'in_progress' | 'done';

/** 에이전트 계획의 한 단계 — AG-UI 공유 상태의 plan 배열에서 온다(src/lib/agent-plan.ts) */
export interface PlanStep {
  content: string;
  status: PlanStepStatus;
}

/** 사람의 승인을 기다리는 도구 호출 — 서버 에이전트(apps/api)가 run 을 멈추고 묻는다 */
export interface PendingApproval {
  /** 도구 호출 id — 답을 보낼 때 이 id 로 고른다 */
  id: string;
  tool: string;
  input: Record<string, unknown>;
  /** 승인이 필요한 이유(정책 설명) */
  reason: string;
  /** human_only: 정책상 사람만 허가할 수 있는 호출 */
  permission: 'ask' | 'human_only';
}

export interface ChatMessage {
  id: string;
  role: MessageRole;
  content: string;
  parts: MessagePart[];
  createdAt: string;
  isStreaming?: boolean;
  error?: string;
  /** 이 응답 동안 에이전트가 마지막으로 보낸 계획 */
  plan?: PlanStep[];
  /** 응답이 멈춰 기다리는 승인 — 답하면 비우고 다음 응답에서 이어 간다 */
  approvals?: PendingApproval[];
}

export interface Conversation {
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  messages: ChatMessage[];
  /**
   * 서버 저장 대화만: 메시지를 서버에서 받았는가. false 면 messages 는 비어 있고 열 때 불러온다.
   * 로컬 저장 대화에는 없다.
   */
  historyLoaded?: boolean;
  /** 서버 저장 대화만: 아직 서버에 만들기 전(첫 메시지를 보내는 중) */
  creating?: boolean;
}
