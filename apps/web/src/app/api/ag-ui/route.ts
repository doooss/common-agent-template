// AG-UI 엔드포인트 — 서버 환경 변수 AGENT_BACKEND 로 고른 백엔드에 연결한다(기본: apps/api).
// 백엔드 · 키 이름은 .env.example, 구현은 src/server/agent/.
import { claudeCodeBackend } from '@/server/agent/claude-code';
import { codexBackend } from '@/server/agent/codex';
import { readAgentConfig, type AgentConfig } from '@/server/agent/config';
import { demoBackend } from '@/server/agent/demo';
import { streamAgentRun, type AgentBackend } from '@/server/agent/events';
import { fastapiBackend } from '@/server/agent/fastapi';
import { proxyAgentRun } from '@/server/agent/proxy';
import { checkAgentRequest } from '@/server/agent/request-guard';
import {
  MAX_BODY_BYTES,
  readBoundedUtf8Body,
  runInputSchema,
  toConversation,
} from '@/server/agent/run-input';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function jsonError(status: number, error: string): Response {
  return new Response(JSON.stringify({ error }), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function modelBackend(
  config: Exclude<AgentConfig, { backend: 'demo' | 'proxy' | 'fastapi' }>,
): AgentBackend {
  switch (config.backend) {
    case 'claude-code':
      return claudeCodeBackend(config);
    case 'codex':
      return codexBackend(config);
  }
}

export async function POST(request: Request) {
  let config: AgentConfig;
  try {
    config = readAgentConfig(process.env);
  } catch (error) {
    console.error('[agent] invalid agent configuration', error);
    return jsonError(
      500,
      '에이전트 서버 설정이 올바르지 않습니다. 서버 로그를 확인하세요.',
    );
  }

  // 데모는 비용 · 로컬 실행이 없어 누구나 부를 수 있다. 나머지는 허용한 호스트의 같은 출처 요청만 —
  // 로컬 CLI 는 localhost 로만, 서버 백엔드(fastapi · proxy)는 localhost 와 AGENT_ALLOWED_HOSTS 로
  if (config.backend !== 'demo') {
    const rejected = checkAgentRequest(
      request,
      'allowedHosts' in config ? config.allowedHosts : [],
    );
    if (rejected) return jsonError(rejected.status, rejected.error);
  }

  const bodyResult = await readBoundedUtf8Body(request, MAX_BODY_BYTES);
  if (!bodyResult.ok) return jsonError(bodyResult.status, bodyResult.error);

  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(bodyResult.text);
  } catch {
    return jsonError(400, 'Invalid JSON request body.');
  }
  const parsed = runInputSchema.safeParse(parsedJson);
  if (!parsed.success)
    return jsonError(400, 'Invalid AG-UI RunAgentInput payload.');

  if (config.backend === 'proxy')
    return proxyAgentRun(config, bodyResult.text, request);

  const input = {
    threadId: parsed.data.threadId || crypto.randomUUID(),
    runId: parsed.data.runId || crypto.randomUUID(),
    messages: toConversation(parsed.data.messages),
    resume: parsed.data.resume ?? [],
  };
  if (config.backend === 'demo')
    return streamAgentRun(request, input, demoBackend);

  if (config.backend === 'fastapi') {
    // 대화는 apps/api 세션(threadId = /api/sessions 가 만든 id)에 있다 — 새 메시지나 승인 답 하나만 보낸다
    if (!parsed.data.threadId)
      return jsonError(400, 'RunAgentInput needs the threadId of a session.');
    if (input.resume.length === 0 && input.messages.length === 0)
      return jsonError(400, 'RunAgentInput needs a user message or resume.');
    return streamAgentRun(request, input, fastapiBackend(config));
  }

  if (input.messages.length === 0)
    return jsonError(400, 'RunAgentInput needs at least one user message.');
  return streamAgentRun(request, input, modelBackend(config));
}
