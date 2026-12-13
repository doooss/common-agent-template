import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { PlanStep } from '@/types/chat';
import { PlanDock } from './plan-dock';

const plan = (...status: PlanStep['status'][]): PlanStep[] =>
  ['분석', '조회', '작성'].map((content, i) => ({
    content,
    status: status[i] ?? 'pending',
  }));

describe('PlanDock', () => {
  it('shows the current step and count collapsed, and the list expanded', () => {
    render(<PlanDock plan={plan('done', 'in_progress')} running />);
    const head = screen.getByRole('button', { name: /조회/ });
    expect(head).toHaveAttribute('aria-expanded', 'false');
    expect(head).toHaveTextContent('1/3');
    fireEvent.click(head);
    expect(screen.getByRole('list', { name: '계획 단계' })).toHaveTextContent(
      '완료: 분석진행 중: 조회대기: 작성',
    );
  });

  it('folds itself when every step is done', () => {
    const { rerender } = render(
      <PlanDock plan={plan('done', 'in_progress')} running />,
    );
    fireEvent.click(screen.getByRole('button', { name: /조회/ }));
    expect(screen.getByRole('list')).toBeInTheDocument();
    rerender(<PlanDock plan={plan('done', 'done', 'done')} running={false} />);
    expect(screen.queryByRole('list')).toBeNull();
    expect(screen.getByText('계획 완료')).toBeInTheDocument();
  });

  it('stays dismissed for the same plan and returns for a new one', () => {
    const onDismiss = vi.fn();
    const { rerender, container } = render(
      <PlanDock plan={plan('done')} running onDismiss={onDismiss} />,
    );
    fireEvent.click(screen.getByRole('button', { name: '계획 닫기' }));
    expect(container).toBeEmptyDOMElement();
    expect(onDismiss).toHaveBeenCalledOnce();
    rerender(<PlanDock plan={plan('done', 'done')} running />);
    expect(container).toBeEmptyDOMElement();
    rerender(
      <PlanDock plan={[{ content: '새 계획', status: 'pending' }]} running />,
    );
    expect(screen.getByText('새 계획')).toBeInTheDocument();
  });

  it('stops the spinner when the run is no longer going', () => {
    const { container, rerender } = render(
      <PlanDock plan={plan('in_progress')} running />,
    );
    fireEvent.click(screen.getByRole('button', { name: /분석/ }));
    expect(container.querySelector('.animate-spin')).not.toBeNull();
    rerender(<PlanDock plan={plan('in_progress')} running={false} />);
    expect(container.querySelector('.animate-spin')).toBeNull();
    expect(screen.getByRole('list')).toHaveTextContent('중단: 분석');
  });

  it('renders nothing for an empty plan', () => {
    const { container } = render(<PlanDock plan={[]} running />);
    expect(container).toBeEmptyDOMElement();
  });
});
