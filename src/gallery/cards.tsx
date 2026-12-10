// 갤러리 카드 — 상태 데이터를 실제 컴포넌트로 그린다
import type { ReactNode } from 'react';
import { MessageItem } from '@/components/chat/message-item';
import { PlanDock } from '@/components/chat/plan-dock';
import { ToolCallCard } from '@/components/chat/tool-call-card';
import { STATES, type CardId } from './states';
import type { CardState } from './types';

export interface GalleryCard {
  id: CardId;
  title: string;
  states: CardState<unknown>[];
  render: (state: CardState<unknown>) => ReactNode;
}

type Payload<C extends CardId> = (typeof STATES)[C][number]['payload'];

// 상태 목록은 id 로 STATES 에서 찾는다 — id 와 상태가 어긋날 수 없게
const card = <C extends CardId>(
  id: C,
  title: string,
  render: (payload: Payload<C>) => ReactNode,
): GalleryCard => ({
  id,
  title,
  states: STATES[id] as CardState<unknown>[],
  render: (state) => render(state.payload as Payload<C>),
});

export const CARDS: GalleryCard[] = [
  card('tool-call', '도구 호출 카드', (toolCall) => (
    <ToolCallCard toolCall={toolCall} />
  )),
  card('message', '메시지', (message) => <MessageItem message={message} />),
  card('plan', '계획 dock', ({ plan, running }) => (
    <PlanDock plan={plan} running={running} />
  )),
];
