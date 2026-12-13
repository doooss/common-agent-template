import { connection } from 'next/server';
import { ChatWorkspace } from '@/components/chat/chat-workspace';
import { conversationStorage } from '@/server/agent/config';

export default async function HomePage() {
  // 저장 위치는 실행 중인 서버의 AGENT_BACKEND 로 정한다 — 빌드 시점 값으로 굳지 않게 요청마다 그린다
  await connection();
  return <ChatWorkspace storage={conversationStorage(process.env)} />;
}
