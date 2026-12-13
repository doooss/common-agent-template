'use client';

import { useEffect, useSyncExternalStore } from 'react';
import { CARDS } from './cards';

const noop = () => () => {};

// 모든 카드의 모든 상태를 한 화면에 그린다 — 디자인 확인과 e2e 의 콘솔 오류 검사용
export function Gallery() {
  // 브라우저에서만 그린다 — 메시지 시각이 서버와 브라우저의 시간대에 따라 달라 hydration 이 어긋나지 않게
  const mounted = useSyncExternalStore(
    noop,
    () => true,
    () => false,
  );
  // 내용이 마운트 뒤에 생기므로 주소의 #<card>/<state> 로 직접 옮겨 간다
  useEffect(() => {
    if (!mounted || !window.location.hash) return;
    document
      .getElementById(decodeURIComponent(window.location.hash.slice(1)))
      ?.scrollIntoView();
  }, [mounted]);
  if (!mounted) return null;
  return (
    <main className="mx-auto flex max-w-3xl flex-col gap-10 p-6">
      <h1 className="text-xl font-semibold">카드 갤러리</h1>
      {CARDS.map((card) => (
        <section key={card.id} aria-labelledby={`gallery-${card.id}`}>
          <h2 id={`gallery-${card.id}`} className="mb-4 text-lg font-medium">
            {card.title}
          </h2>
          <div className="flex flex-col gap-6">
            {card.states.map((state) => (
              <article
                key={state.id}
                id={`${card.id}/${state.id}`}
                data-testid={`gallery-${card.id}-${state.id}`}
                className="rounded-card border p-4"
              >
                <h3 className="text-body font-medium">{state.title}</h3>
                {state.note && (
                  <p className="text-muted-foreground text-meta mb-3">
                    {state.note}
                  </p>
                )}
                {card.render(state)}
              </article>
            ))}
          </div>
        </section>
      ))}
    </main>
  );
}
