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

export interface ChatMessage {
  id: string;
  role: MessageRole;
  content: string;
  parts: MessagePart[];
  createdAt: string;
  isStreaming?: boolean;
  error?: string;
}

export interface Conversation {
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  messages: ChatMessage[];
}
