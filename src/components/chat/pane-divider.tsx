'use client';

import { useRef, type PointerEvent } from 'react';
import styles from './conversation-layout.module.css';

interface DragState {
  pointer: number;
  startX: number;
  startWidth: number;
  width: number;
}

export function PaneDivider({
  label,
  controls,
  value,
  min,
  max,
  defaultWidth,
  growsRight = true,
  onResize,
}: {
  label: string;
  controls: string;
  value: number;
  min: number;
  max: number;
  defaultWidth: number;
  growsRight?: boolean;
  onResize: (width: number) => void;
}) {
  const drag = useRef<DragState | null>(null);
  const direction = growsRight ? 1 : -1;
  const clamp = (width: number) =>
    Math.max(min, Math.min(max, Math.round(width)));

  const finish = (commit: boolean) => {
    const state = drag.current;
    if (!state) return;
    drag.current = null;
    document.documentElement.removeAttribute('data-workspace-resizing');
    onResize(commit ? state.width : state.startWidth);
  };

  const handleMove = (event: PointerEvent<HTMLDivElement>) => {
    const state = drag.current;
    if (!state || state.pointer !== event.pointerId) return;
    const rootFontSize = Number.parseFloat(
      getComputedStyle(document.documentElement).fontSize,
    );
    const scale =
      Number.isFinite(rootFontSize) && rootFontSize > 0 ? rootFontSize / 16 : 1;
    state.width = clamp(
      state.startWidth + ((event.clientX - state.startX) / scale) * direction,
    );
    onResize(state.width);
  };

  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label={label}
      aria-controls={controls}
      aria-valuemin={min}
      aria-valuemax={max}
      aria-valuenow={value}
      tabIndex={0}
      className={styles.divider}
      onPointerDown={(event) => {
        if (event.button !== 0 || drag.current) return;
        event.currentTarget.focus({ preventScroll: true });
        event.currentTarget.setPointerCapture(event.pointerId);
        drag.current = {
          pointer: event.pointerId,
          startX: event.clientX,
          startWidth: value,
          width: value,
        };
        document.documentElement.setAttribute('data-workspace-resizing', '');
      }}
      onPointerMove={handleMove}
      onPointerUp={(event) => {
        if (drag.current?.pointer === event.pointerId) finish(true);
      }}
      onPointerCancel={() => finish(false)}
      onLostPointerCapture={() => finish(false)}
      onDoubleClick={() => onResize(clamp(defaultWidth))}
      onKeyDown={(event) => {
        if (event.key === 'Escape' && drag.current) {
          event.preventDefault();
          finish(false);
          return;
        }
        const step = (event.shiftKey ? 32 : 8) * direction;
        const targets: Record<string, number> = {
          ArrowLeft: value - step,
          ArrowRight: value + step,
          Home: min,
          End: max,
        };
        const target = targets[event.key];
        if (target === undefined) return;
        event.preventDefault();
        onResize(clamp(target));
      }}
    >
      <span aria-hidden="true" />
    </div>
  );
}
