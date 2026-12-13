// 대화 목록 · 새 대화 — 서버 저장(AGENT_BACKEND=fastapi)이면 apps/api 세션, 아니면 { storage: 'local' }.
// 목록 · 응답 모양은 src/server/agent/transcript.ts.
import {
  json,
  readJsonBody,
  readSessionConfig,
  titleBodySchema,
  withServerSessions,
} from '@/server/agent/session-route';
import { createSession, listSessions } from '@/server/agent/transcript';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// 응답에는 늘 storage 가 있다 — 클라이언트가 실패한 응답으로도 저장 위치를 안다
export async function GET(request: Request) {
  const result = readSessionConfig();
  if (!result.ok) return result.response;
  // 브라우저 저장 설정 — 알려 줄 것은 저장 위치뿐이다
  if (!result.config) return json(200, { storage: 'local' });
  const response = await withServerSessions(
    request,
    { jsonBody: false },
    async (config) =>
      json(200, {
        storage: 'server',
        sessions: await listSessions(config, request.signal),
      }),
  );
  if (response.ok) return response;
  const body: unknown = await response.json().catch(() => ({}));
  return json(response.status, {
    ...(typeof body === 'object' && body !== null ? body : {}),
    storage: 'server',
  });
}

export async function POST(request: Request) {
  return withServerSessions(request, { jsonBody: true }, async (config) => {
    const body = await readJsonBody(request, titleBodySchema);
    if (!body.ok) return body.response;
    const session = await createSession(
      config,
      body.data.title,
      request.signal,
    );
    return json(201, { session });
  });
}
