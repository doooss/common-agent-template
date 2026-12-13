// 에이전트 계획 — AG-UI 공유 상태(STATE_SNAPSHOT · STATE_DELTA)의 `plan` 배열을 화면용 단계 목록으로 바꾼다.
// 상태는 에이전트가 정한 값이므로 모양을 검사하고, 맞지 않는 항목은 버린다.
//
// 에이전트 쪽 약속: state.plan = [{ content: string, status: 'pending' | 'in_progress' | 'done' }, …]
// (title · text 도 content 로, completed · running · in-progress 같은 흔한 상태 이름도 받는다)
// 클라이언트는 상태를 에이전트로 돌려보내지 않는다(매 턴 state: {}) — 계획이 있는 run 은
// STATE_SNAPSHOT 으로 시작하고, 그 뒤에 STATE_DELTA 를 보낸다. plan 을 지우면(remove · []) dock 이 내려간다.
import type { PlanStep, PlanStepStatus } from '@/types/chat';

export const MAX_PLAN_STEPS = 30;
const MAX_STEP_LENGTH = 200;

// Map 으로 둔다 — 일반 객체는 `constructor` · `__proto__` 같은 상태 이름이 상속된 값과 맞아 버린다
const STATUS_ALIASES = new Map<string, PlanStepStatus>([
  ['pending', 'pending'],
  ['todo', 'pending'],
  ['in_progress', 'in_progress'],
  ['inprogress', 'in_progress'],
  ['running', 'in_progress'],
  ['active', 'in_progress'],
  ['done', 'done'],
  ['completed', 'done'],
  ['complete', 'done'],
]);

// 줄 · 방향 제어 문자 — 이모지를 잇는 ZWJ(U+200D)는 남긴다
const CONTROL_RE =
  /[\p{Cc}\u200B\u200E\u200F\u202A-\u202E\u2066-\u2069\uFEFF]+/gu;

function normalizeStep(raw: unknown): PlanStep | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const step = raw as Record<string, unknown>;
  const text = [step.content, step.title, step.text].find(
    (v): v is string => typeof v === 'string' && v.trim().length > 0,
  );
  if (!text) return null;
  const status =
    typeof step.status === 'string'
      ? (STATUS_ALIASES.get(step.status.toLowerCase().replace(/[-\s]/g, '_')) ??
        STATUS_ALIASES.get(step.status.toLowerCase()))
      : undefined;
  return {
    content: Array.from(text.replace(CONTROL_RE, ' ').trim())
      .slice(0, MAX_STEP_LENGTH)
      .join(''),
    status: status ?? 'pending',
  };
}

/** 단계 배열 → 정규화된 단계. 배열이 아니면 undefined(계획 없음), 빈 배열은 "계획을 지웠다" */
export function normalizePlan(raw: unknown): PlanStep[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  return raw
    .slice(0, MAX_PLAN_STEPS)
    .map(normalizeStep)
    .filter((step): step is PlanStep => step !== null);
}

/** 에이전트 상태에서 계획을 꺼낸다 */
export function planFromState(state: unknown): PlanStep[] | undefined {
  if (!state || typeof state !== 'object' || Array.isArray(state))
    return undefined;
  return normalizePlan((state as Record<string, unknown>).plan);
}

export function planProgress(plan: PlanStep[]) {
  const done = plan.filter((s) => s.status === 'done').length;
  const current =
    plan.find((s) => s.status === 'in_progress') ??
    plan.find((s) => s.status !== 'done');
  return {
    done,
    total: plan.length,
    allDone: plan.length > 0 && done === plan.length,
    current,
  };
}
