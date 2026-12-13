// 대화 하나 — 다시 열기(메시지), 이름 바꾸기, 지우기. 서버 저장(AGENT_BACKEND=fastapi)일 때만.
import {
  json,
  parseSessionId,
  readJsonBody,
  titleBodySchema,
  withServerSessions,
} from '@/server/agent/session-route';
import {
  deleteSession,
  loadTranscript,
  renameSession,
} from '@/server/agent/transcript';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

interface RouteContext {
  params: Promise<{ id: string }>;
}

const INVALID_ID = { error: '대화 id 가 올바르지 않습니다.' };

export async function GET(request: Request, { params }: RouteContext) {
  const id = parseSessionId((await params).id);
  if (!id) return json(400, INVALID_ID);
  return withServerSessions(request, { jsonBody: false }, async (config) =>
    json(200, await loadTranscript(config, id, request.signal)),
  );
}

export async function PATCH(request: Request, { params }: RouteContext) {
  const id = parseSessionId((await params).id);
  if (!id) return json(400, INVALID_ID);
  return withServerSessions(request, { jsonBody: true }, async (config) => {
    const body = await readJsonBody(request, titleBodySchema);
    if (!body.ok) return body.response;
    const session = await renameSession(
      config,
      id,
      body.data.title,
      request.signal,
    );
    return json(200, { session });
  });
}

export async function DELETE(request: Request, { params }: RouteContext) {
  const id = parseSessionId((await params).id);
  if (!id) return json(400, INVALID_ID);
  return withServerSessions(request, { jsonBody: false }, async (config) => {
    await deleteSession(config, id, request.signal);
    return json(200, { deleted: true });
  });
}
