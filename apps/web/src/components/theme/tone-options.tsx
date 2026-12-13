'use client';

import { useId } from 'react';
import { Check } from 'lucide-react';
import { buttonVariants } from '@/components/ui/button';
import { tones, type ToneId } from '@/lib/tones';
import { cn } from '@/lib/utils';
import { useWorkspaceViewStore } from '@/stores/workspace-view-store';

const toneEntries = Object.entries(tones) as [ToneId, (typeof tones)[ToneId]][];

/** White-point tone picker; same radio pattern as the color-mode options. */
export function ToneOptions({ className }: { className?: string }) {
  const current = useWorkspaceViewStore((state) => state.tone);
  const setView = useWorkspaceViewStore((state) => state.setView);
  const group = useId();

  return (
    <fieldset
      role="radiogroup"
      aria-labelledby={`${group}-label`}
      className={cn(
        'bg-muted min-h-control rounded-card inline-flex min-w-0 flex-wrap items-center gap-0.5 p-0.5',
        className,
      )}
    >
      <legend id={`${group}-label`} className="sr-only">
        톤
      </legend>
      {toneEntries.map(([id, tone]) => (
        <label key={id} className="cursor-pointer" title={tone.detail}>
          <input
            type="radio"
            name={group}
            value={id}
            checked={current === id}
            onChange={() => setView({ tone: id })}
            className="peer sr-only"
          />
          <span
            className={cn(
              buttonVariants({ size: 'compact', variant: 'ghost' }),
              'text-muted-foreground peer-checked:bg-card peer-checked:text-foreground peer-checked:shadow-raised peer-focus-visible:outline-ring peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2',
            )}
          >
            <span
              aria-hidden="true"
              className="border-border size-3 shrink-0 rounded-full border"
              style={{
                background: `linear-gradient(135deg, ${tone.preview.lightBackground} 50%, ${tone.preview.darkBackground} 50%)`,
              }}
            />
            {tone.name}
            <Check
              aria-hidden="true"
              className={current === id ? undefined : 'invisible'}
            />
          </span>
        </label>
      ))}
    </fieldset>
  );
}
