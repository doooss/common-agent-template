'use client';

import { useId } from 'react';
import { Check, Monitor, Moon, Sun } from 'lucide-react';
import { Button, buttonVariants } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import {
  useWorkspaceViewStore,
  type ThemePreference,
} from '@/stores/workspace-view-store';

const themes: ReadonlyArray<{
  value: ThemePreference;
  label: string;
  Icon: typeof Sun;
}> = [
  { value: 'light', label: '라이트', Icon: Sun },
  { value: 'dark', label: '다크', Icon: Moon },
  { value: 'system', label: '시스템', Icon: Monitor },
];

interface ThemeToggleProps {
  variant?: 'icon' | 'options';
  className?: string;
}

export function ThemeToggle({ variant = 'icon', className }: ThemeToggleProps) {
  const current = useWorkspaceViewStore((state) => state.theme);
  const setView = useWorkspaceViewStore((state) => state.setView);
  const group = useId();

  if (variant === 'options') {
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
          색상 테마
        </legend>
        {themes.map(({ value, label, Icon }) => (
          <label key={value} className="cursor-pointer">
            <input
              type="radio"
              name={group}
              value={value}
              checked={current === value}
              onChange={() => setView({ theme: value })}
              className="peer sr-only"
            />
            <span
              className={cn(
                buttonVariants({ size: 'compact', variant: 'ghost' }),
                'text-muted-foreground peer-checked:bg-card peer-checked:text-foreground peer-checked:shadow-raised peer-focus-visible:outline-ring peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2',
              )}
            >
              <Icon aria-hidden="true" />
              {label}
              <Check
                aria-hidden="true"
                className={current === value ? undefined : 'invisible'}
              />
            </span>
          </label>
        ))}
      </fieldset>
    );
  }

  const choice = themes.find(({ value }) => value === current) ?? themes[2]!;
  const cycle = () => {
    const next = (themes.indexOf(choice) + 1) % themes.length;
    setView({ theme: themes[next]!.value });
  };

  return (
    <Button
      type="button"
      variant="ghost"
      size="icon-sm"
      onClick={cycle}
      className={className}
      aria-label={`테마 변경 (현재: ${choice.label})`}
      title={`테마: ${choice.label}`}
    >
      <choice.Icon aria-hidden="true" />
    </Button>
  );
}
