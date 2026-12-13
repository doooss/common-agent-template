// 갤러리 상태마다 실제 컴포넌트가 콘솔 오류 없이 그려지는지 — 동작 검사는 각 컴포넌트의 테스트에 둔다
import { act, fireEvent, render } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { CARDS } from './cards';
import { OPENUI_MESSAGE_STATES } from './states/message';

describe('gallery states', () => {
  it('has unique card ids and URL-safe, unique state ids per card', () => {
    expect(new Set(CARDS.map((c) => c.id)).size).toBe(CARDS.length);
    for (const card of CARDS) {
      expect(card.states.length).toBeGreaterThan(0);
      expect(new Set(card.states.map((s) => s.id)).size).toBe(
        card.states.length,
      );
      for (const s of card.states) expect(s.id).toMatch(/^[a-z0-9-]+$/);
    }
  });

  it('keeps every payload plain JSON, as stored messages are', () => {
    for (const card of CARDS)
      for (const s of card.states)
        expect(JSON.parse(JSON.stringify(s.payload))).toEqual(s.payload);
  });

  for (const card of CARDS)
    for (const state of card.states)
      it(`${card.id} / ${state.id} renders without a console error`, async () => {
        const errors = vi.spyOn(console, 'error');
        let container!: HTMLElement;
        // 렌더 뒤 effect · 늦은 상태 갱신에서 나는 오류도 잡는다
        await act(async () => {
          ({ container } = render(<>{card.render(state)}</>));
        });
        expect(container.firstElementChild).toBeTruthy();
        // 접힌 도구 카드를 펼쳐 인자 · 결과도 그린다
        if (card.id === 'tool-call')
          for (const button of container.querySelectorAll(
            'button[aria-expanded]',
          ))
            await act(async () => {
              fireEvent.click(button);
            });
        if (card.id === 'message' && OPENUI_MESSAGE_STATES.includes(state.id))
          expect(
            container.querySelector('[data-openui-surface]'),
          ).not.toBeNull();
        await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
        expect(errors).not.toHaveBeenCalled();
      });
});
