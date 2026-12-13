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
}

export interface Conversation {
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  messages: ChatMessage[];
}
