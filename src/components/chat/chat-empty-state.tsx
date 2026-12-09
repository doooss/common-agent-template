'use client';

import {
  BarChart3,
  Code2,
  GitCompare,
  SlidersHorizontal,
  Sparkles,
} from 'lucide-react';
import { Button } from '@/components/ui/button';

const STARTERS = [
  {
    icon: BarChart3,
    label: 'KPI · 차트 대시보드',
    detail: 'OpenUI 카드 · 차트 · 테이블 스트리밍',
    prompt: '이번 달 서비스 지표 대시보드를 보여줘',
  },
  {
    icon: SlidersHorizontal,
    label: '인터랙티브 설정 폼',
    detail: 'Input · Select · OptionCards · 제출 액션',
    prompt: '에이전트 워크플로 설정 폼을 만들어줘',
  },
  {
    icon: GitCompare,
    label: '아키텍처 비교표',
    detail: 'AG-UI + OpenUI Lang 장단점 정리',
    prompt: 'AG-UI와 OpenUI 생성형 UI 장단점을 비교표로 정리해줘',
  },
  {
    icon: Code2,
    label: 'Markdown + OpenUI 혼합',
    detail: '일반 대화 설명과 액션 카드 결합',
    prompt: 'AG-UI와 OpenUI 연동 구조가 어떻게 동작하는지 설명해줘',
  },
] as const;

export function ChatEmptyState({
  appName,
  aguiUrl,
  onSelectPrompt,
}: {
  appName: string;
  aguiUrl: string;
  onSelectPrompt: (prompt: string) => void;
}) {
  return (
    <div className="flex flex-1 flex-col justify-center py-8">
      <div className="mb-5 space-y-2">
        <div className="text-muted-foreground text-meta flex flex-wrap items-center gap-1.5">
          <Sparkles
            className="text-chart size-3.5 shrink-0"
            aria-hidden="true"
          />
          <span>AG-UI · OpenUI 연결됨</span>
          <span aria-hidden="true">·</span>
          <span className="font-mono">{aguiUrl}</span>
        </div>
        <h2 className="text-title text-foreground">
          {appName}에게 무엇이든 물어보세요
        </h2>
        <p className="text-body text-muted-foreground max-w-xl">
          일반 대화는 Markdown으로, 대시보드·비교표·입력 폼은 OpenUI Lang 생성형
          UI로 실시간 스트리밍됩니다.
        </p>
      </div>

      <div className="grid min-w-0 grid-cols-[repeat(auto-fit,minmax(min(100%,14rem),1fr))] gap-2">
        {STARTERS.map(({ icon: Icon, label, detail, prompt }) => (
          <Button
            key={label}
            type="button"
            variant="ghost"
            onClick={() => onSelectPrompt(prompt)}
            className="border-workspace-divider bg-card/60 hover:bg-accent rounded-card h-auto min-w-0 justify-start gap-2.5 border px-3 py-2.5 text-left"
          >
            <Icon
              className="text-muted-foreground mt-0.5 size-4 shrink-0 self-start"
              aria-hidden="true"
            />
            <span className="grid min-w-0 grow gap-0.5">
              <span className="text-body font-medium wrap-anywhere">
                {label}
              </span>
              <span className="text-meta text-muted-foreground truncate font-normal">
                {detail}
              </span>
            </span>
          </Button>
        ))}
      </div>
    </div>
  );
}
