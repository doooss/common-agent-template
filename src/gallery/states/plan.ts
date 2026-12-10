// PlanDock 상태 — AG-UI 공유 상태의 plan 배열(src/lib/agent-plan.ts)
import type { PlanStep } from '@/types/chat';
import type { CardState } from '../types';

export interface PlanDockPayload {
  plan: PlanStep[];
  running: boolean;
}

const steps = (...status: PlanStep['status'][]): PlanStep[] =>
  ['요청 분석', '데이터 조회', '답변 작성'].map((content, i) => ({
    content,
    status: status[i] ?? 'pending',
  }));

export const planStates: CardState<PlanDockPayload>[] = [
  {
    id: 'running',
    title: '진행 중',
    note: '접힌 줄에 지금 단계 · 몇 단계째인지 · 진행 막대',
    payload: { plan: steps('done', 'in_progress'), running: true },
  },
  {
    id: 'stopped',
    title: '중단된 계획',
    note: '응답이 멈추면 진행 중 단계의 아이콘이 돌지 않는다',
    payload: { plan: steps('done', 'in_progress'), running: false },
  },
  {
    id: 'done',
    title: '모두 완료',
    note: '스스로 접히고 완료 표시로 남는다 — 닫으면 다음 계획까지 숨는다',
    payload: { plan: steps('done', 'done', 'done'), running: false },
  },
  {
    id: 'long-step',
    title: '긴 단계 이름',
    note: '접힌 줄은 말줄임, 펼친 목록은 줄바꿈',
    payload: {
      plan: [
        {
          content:
            '지난 6개월 채널별 유입과 전환율을 비교하고 주말 가입 급증의 원인이 될 만한 캠페인을 찾는다',
          status: 'in_progress',
        },
        { content: '정리', status: 'pending' },
      ],
      running: true,
    },
  },
];
