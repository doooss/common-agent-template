// 요청 본문(AG-UI RunAgentInput) 읽기 · 검증 — 크기를 넘는 본문은 끝까지 읽지 않는다.
import { z } from 'zod';
import type { AgentMessage } from './events';

export const MAX_BODY_BYTES = 64 * 1024;

const incomingMessageSchema = z.object({
  id: z.string().max(128).optional(),
  role: z.string().max(32).optional(),
  content: z.unknown().optional(),
});

const resumeEntrySchema = z.object({
  interruptId: z.string().min(1).max(128),
  status: z.enum(['resolved', 'cancelled']),
  payload: z.unknown().optional(),
});

// 모르는 필드(state · tools · context 등)는 받아 두기만 한다 — 프록시는 원문 본문을 그대로 넘긴다
export const runInputSchema = z.object({
  threadId: z.string().min(1).max(128).optional(),
  runId: z.string().min(1).max(128).optional(),
  messages: z.array(incomingMessageSchema).max(200).optional(),
  resume: z.array(resumeEntrySchema).max(100).optional(),
});

export type RunInput = z.infer<typeof runInputSchema>;
type IncomingMessage = z.infer<typeof incomingMessageSchema>;

export type BodyResult =
  { ok: true; text: string } | { ok: false; status: 400 | 413; error: string };

export async function readBoundedUtf8Body(
  request: Request,
  maxBytes: number,
): Promise<BodyResult> {
  const headerLength = request.headers.get('content-length');
  if (headerLength !== null) {
    const parsedLength = Number(headerLength);
    if (Number.isFinite(parsedLength) && parsedLength > maxBytes) {
      return {
        ok: false,
        status: 413,
        error: 'Request body exceeds size limit.',
      };
    }
  }

  if (!request.body) {
    return { ok: true, text: '' };
  }

  const reader = request.body.getReader();
  const decoder = new TextDecoder('utf-8', { fatal: false });
  let totalBytes = 0;
  let text = '';

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      totalBytes += value.byteLength;
      if (totalBytes > maxBytes) {
        await reader.cancel().catch(() => undefined);
        return {
          ok: false,
          status: 413,
          error: 'Request body exceeds size limit.',
        };
      }
      text += decoder.decode(value, { stream: true });
    }
    text += decoder.decode();
    return { ok: true, text };
  } catch {
    return { ok: false, status: 400, error: 'Failed to read request body.' };
  }
}

/**
 * 모델에 보낼 대화 — 문자열 내용의 user · assistant 메시지만, user 로 시작하고 user 로 끝나게 다듬는다.
 * user 메시지가 없으면 빈 배열.
 */
export function toConversation(
  messages: IncomingMessage[] | undefined,
): AgentMessage[] {
  const conversation: AgentMessage[] = [];
  for (const message of messages ?? []) {
    if (message.role !== 'user' && message.role !== 'assistant') continue;
    if (typeof message.content !== 'string' || !message.content.trim())
      continue;
    conversation.push({ role: message.role, content: message.content });
  }
  while (conversation[0] && conversation[0].role !== 'user')
    conversation.shift();
  while (conversation.length && conversation.at(-1)!.role !== 'user')
    conversation.pop();
  return conversation;
}
