// 카드 id → 상태 목록. 데이터만 — Playwright e2e 도 가져다 쓴다
import type { CardState } from '../types';
import { messageStates } from './message';
import { planStates } from './plan';
import { toolCallStates } from './tool-call';

export const STATES = {
  'tool-call': toolCallStates,
  message: messageStates,
  plan: planStates,
} satisfies Record<string, CardState<unknown>[]>;

export type CardId = keyof typeof STATES;

/** 이름 붙은 상태의 데이터. 오타 · 이름 변경은 바로 실패한다 */
export function statePayload<C extends CardId>(
  card: C,
  id: string,
): (typeof STATES)[C][number]['payload'] {
  const state = (STATES[card] as CardState<unknown>[]).find((s) => s.id === id);
  if (!state) throw new Error(`no gallery state ${card}/${id}`);
  return state.payload as (typeof STATES)[C][number]['payload'];
}
