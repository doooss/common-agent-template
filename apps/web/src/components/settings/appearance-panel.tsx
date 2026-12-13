'use client';

import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { ThemeToggle } from '@/components/theme/theme-toggle';
import { ToneOptions } from '@/components/theme/tone-options';
import { useColorScheme } from '@/components/theme/use-color-scheme';
import {
  darkThemeColors,
  darkThemes,
  type DarkThemeId,
} from '@/lib/dark-themes';
import { tones } from '@/lib/tones';
import {
  DEFAULT_AGUI_URL,
  isValidAguiUrl,
  isWorkspaceFont,
  useWorkspaceViewStore,
  workspaceViewDefaults as defaults,
  workspaceViewRanges as ranges,
  type WorkspaceView,
} from '@/stores/workspace-view-store';
import styles from '@/components/chat/conversation-layout.module.css';
import { SERVER_AGUI_URL, useChatStore } from '@/stores/chat-store';

const TEXT_PRESETS = [
  { id: 'compact', label: '촘촘하게', size: 12 },
  { id: 'standard', label: '보통', size: 13 },
  { id: 'comfortable', label: '읽기 편하게', size: 14 },
] as const;

const BUILTIN_FONTS = [
  { value: 'app', label: 'Pretendard Variable (기본)' },
  { value: 'systemSans', label: '시스템 산세리프' },
  { value: 'systemSerif', label: '시스템 세리프' },
] as const;

const INTERFACE_DEFAULTS = {
  theme: defaults.theme,
  tone: defaults.tone,
  darkTheme: defaults.darkTheme,
  accent: defaults.accent,
  uiScale: defaults.uiScale,
};

const TEXT_DEFAULTS = {
  uiFont: defaults.uiFont,
  baseSize: defaults.baseSize,
  chatLineHeight: defaults.chatLineHeight,
  readingWidth: defaults.readingWidth,
  readingFullWidth: defaults.readingFullWidth,
};

const LIST_DEFAULTS = {
  roomWidth: defaults.roomWidth,
  density: defaults.density,
};

const SELECT_CLASS =
  'border-input focus-visible:outline-ring min-h-control w-full rounded-md border bg-card px-2.5 py-1 text-body focus-visible:outline-2 focus-visible:outline-offset-2';

const FOCUSABLE_SELECTOR =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

function RangeRow({
  label,
  value,
  unit,
  min,
  max,
  step,
  disabled,
  onChange,
}: {
  label: string;
  value: number;
  unit: string;
  min: number;
  max: number;
  step: number;
  disabled?: boolean;
  onChange: (value: number) => void;
}) {
  const id = useId();
  return (
    <div className="grid min-w-0 gap-1">
      <div className="text-body flex flex-wrap items-center justify-between gap-2">
        <label htmlFor={id} className="font-medium">
          {label}
        </label>
        <output htmlFor={id} className="text-meta tabular-nums">
          {value}
          {unit}
        </output>
      </div>
      <input
        id={id}
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        aria-valuetext={`${value}${unit}`}
        disabled={disabled}
        onChange={(event) => onChange(event.currentTarget.valueAsNumber)}
        className="accent-primary focus-visible:outline-ring min-h-control w-full cursor-pointer rounded-sm focus-visible:outline-2 focus-visible:outline-offset-2 disabled:opacity-50"
      />
    </div>
  );
}

function SectionCard({
  title,
  description,
  action,
  children,
}: {
  title: string;
  description?: string;
  action?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <section className="border-border bg-card rounded-card border">
      <header className="border-border flex flex-wrap items-start justify-between gap-2 border-b p-3">
        <div className="min-w-0 flex-[1_1_10rem]">
          <h3 className="text-heading text-foreground text-balance">{title}</h3>
          {description && (
            <p className="text-meta text-muted-foreground mt-0.5">
              {description}
            </p>
          )}
        </div>
        {action && <div className="max-w-full min-w-0">{action}</div>}
      </header>
      <div className="grid gap-3 p-3">{children}</div>
    </section>
  );
}

function useIsCompactViewport(): boolean {
  const [compact, setCompact] = useState(() =>
    typeof window !== 'undefined'
      ? !window.matchMedia('(min-width: 1024px)').matches
      : false,
  );

  useEffect(() => {
    const media = window.matchMedia('(min-width: 1024px)');
    const update = () => setCompact(!media.matches);
    update();
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, []);

  return compact;
}

interface AppearancePanelProps {
  openerRef?: React.RefObject<HTMLButtonElement | null>;
  onClose: () => void;
}

export function AppearancePanel({ openerRef, onClose }: AppearancePanelProps) {
  const view = useWorkspaceViewStore();
  const mode = useColorScheme(view.theme);
  const isCompact = useIsCompactViewport();
  const darkPalette = darkThemeColors(view.darkTheme);
  const tonePreview = tones[view.tone].preview;
  const resolvedAccent =
    view.accent === 'default'
      ? mode === 'dark'
        ? (darkPalette?.accent ?? tonePreview.darkPrimary)
        : tonePreview.lightPrimary
      : view.accent;

  const panelRef = useRef<HTMLElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const accentInputRef = useRef<HTMLInputElement>(null);
  const titleId = useId();
  const darkThemeSelectId = useId();
  const fontSelectId = useId();
  const customFontId = useId();
  const endpointInputId = useId();
  const endpointErrorId = useId();

  // 서버 저장 대화(AGENT_BACKEND=fastapi)는 이 앱의 AG-UI 경로로만 보낸다 — 엔드포인트를 바꿀 수 없다
  const serverStorage = useChatStore((state) => state.storage === 'server');
  const [endpointDraft, setEndpointDraft] = useState(view.aguiUrl);
  const [endpointError, setEndpointError] = useState('');
  const isBuiltinFont = BUILTIN_FONTS.some((f) => f.value === view.uiFont);
  const [editingCustomFont, setEditingCustomFont] = useState(!isBuiltinFont);
  const [customFontDraft, setCustomFontDraft] = useState(
    isBuiltinFont ? '' : view.uiFont,
  );

  useEffect(() => {
    setEndpointDraft(view.aguiUrl);
    setEndpointError('');
  }, [view.aguiUrl]);

  useEffect(() => {
    const builtin = BUILTIN_FONTS.some((f) => f.value === view.uiFont);
    setEditingCustomFont(!builtin);
    setCustomFontDraft(builtin ? '' : view.uiFont);
  }, [view.uiFont]);

  const handleClose = useCallback(() => {
    onClose();
    requestAnimationFrame(() =>
      openerRef?.current?.focus({ preventScroll: true }),
    );
  }, [onClose, openerRef]);

  useEffect(() => {
    headingRef.current?.focus({ preventScroll: true });
  }, []);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (
        event.key === 'Escape' &&
        !event.defaultPrevented &&
        !event.isComposing
      ) {
        const active = document.activeElement;
        if (
          active instanceof HTMLSelectElement ||
          (active instanceof HTMLInputElement && active.type === 'color')
        ) {
          return;
        }
        if (document.querySelector('[role="alertdialog"], [role="menu"]')) {
          return;
        }
        event.preventDefault();
        handleClose();
        return;
      }

      if (event.key === 'Tab' && isCompact && panelRef.current) {
        const focusables = Array.from(
          panelRef.current.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR),
        );
        if (focusables.length === 0) return;
        const first = focusables[0]!;
        const last = focusables[focusables.length - 1]!;
        const active = document.activeElement;
        const inside = active !== null && panelRef.current.contains(active);
        if (event.shiftKey) {
          if (
            !inside ||
            active === headingRef.current ||
            active === panelRef.current ||
            active === first
          ) {
            event.preventDefault();
            last.focus();
          }
        } else if (!inside || active === last) {
          event.preventDefault();
          first.focus();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleClose, isCompact]);

  const applyEndpoint = () => {
    const trimmed = endpointDraft.trim();
    if (!trimmed) {
      view.setView({ aguiUrl: DEFAULT_AGUI_URL });
      setEndpointDraft(DEFAULT_AGUI_URL);
      setEndpointError('');
      toast.success('기본 AG-UI 엔드포인트로 설정되었습니다.');
      return;
    }
    if (!isValidAguiUrl(trimmed)) {
      setEndpointError(
        '상대 경로(/...) 또는 자격 증명이 없는 http(s):// URL만 입력할 수 있습니다.',
      );
      return;
    }
    view.setView({ aguiUrl: trimmed });
    setEndpointDraft(trimmed);
    setEndpointError('');
    toast.success('AG-UI 엔드포인트가 적용되었습니다.');
  };

  const groupResetButton = (values: Partial<WorkspaceView>, label: string) => {
    const unchanged = Object.entries(values).every(
      ([key, val]) => view[key as keyof WorkspaceView] === val,
    );
    return (
      <Button
        type="button"
        size="compact"
        variant="ghost"
        disabled={unchanged}
        onClick={() => {
          view.setView(values);
        }}
      >
        {label}
      </Button>
    );
  };

  const showCustomFontInput = editingCustomFont || !isBuiltinFont;

  return (
    <>
      {isCompact && (
        <div
          className="bg-scrim fixed inset-0 z-40"
          onClick={handleClose}
          aria-hidden="true"
        />
      )}

      <aside
        ref={panelRef}
        role={isCompact ? 'dialog' : 'complementary'}
        aria-modal={isCompact || undefined}
        aria-labelledby={titleId}
        className="border-workspace-divider bg-background fixed inset-y-0 right-0 z-50 flex h-full w-full max-w-[360px] shrink-0 flex-col border-l lg:static lg:z-auto"
      >
        <header
          className={`${styles.toolbar} flex shrink-0 items-center justify-between gap-2 px-3`}
        >
          <h2
            ref={headingRef}
            id={titleId}
            tabIndex={-1}
            className="text-heading min-w-0 truncate outline-none"
          >
            화면 및 AG-UI 설정
          </h2>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            onClick={handleClose}
            aria-label="설정 닫기"
          >
            <X aria-hidden="true" />
          </Button>
        </header>

        <div className="min-h-0 flex-1 scrollbar-thin space-y-4 overflow-y-auto overscroll-contain p-3">
          <p className="text-meta text-muted-foreground">
            모든 설정은 이 브라우저에 로컬 저장되며 즉시 반영됩니다.
          </p>

          {serverStorage ? (
            <SectionCard
              title="AG-UI 연결"
              description="대화를 서버에 저장하는 설정입니다. 에이전트 요청은 이 앱의 서버 경로로 보냅니다."
            >
              <p className="text-body font-mono">{SERVER_AGUI_URL}</p>
            </SectionCard>
          ) : (
            <SectionCard
              title="AG-UI 연결"
              description="표준 AG-UI SSE 엔드포인트를 지정하거나 내장 데모를 사용합니다."
              action={groupResetButton(
                { aguiUrl: DEFAULT_AGUI_URL },
                '기본값 복원',
              )}
            >
              <div className="grid gap-1.5">
                <label
                  htmlFor={endpointInputId}
                  className="text-body font-medium"
                >
                  엔드포인트 URL
                </label>
                <div className="flex gap-1.5">
                  <Input
                    id={endpointInputId}
                    value={endpointDraft}
                    aria-invalid={Boolean(endpointError) || undefined}
                    aria-describedby={
                      endpointError ? endpointErrorId : undefined
                    }
                    onChange={(event) => {
                      setEndpointDraft(event.target.value);
                      if (endpointError) setEndpointError('');
                    }}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter') {
                        event.preventDefault();
                        applyEndpoint();
                      }
                    }}
                    placeholder={DEFAULT_AGUI_URL}
                    className="font-mono"
                  />
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={applyEndpoint}
                  >
                    적용
                  </Button>
                </div>
                {endpointError && (
                  <p
                    id={endpointErrorId}
                    role="alert"
                    className="text-status-danger text-meta"
                  >
                    {endpointError}
                  </p>
                )}
              </div>
            </SectionCard>
          )}

          <SectionCard
            title="인터페이스"
            action={groupResetButton(INTERFACE_DEFAULTS, '기본값 복원')}
          >
            <div className="grid gap-1.5">
              <p className="text-body font-medium">색상 모드</p>
              <ThemeToggle variant="options" />
            </div>

            <div className="grid gap-1.5">
              <p className="text-body font-medium">톤</p>
              <ToneOptions />
              <p className="text-meta text-muted-foreground">
                {tones[view.tone].detail} · 다크 테마 프리셋을 고르면 다크
                모드에서는 프리셋 색이 우선합니다.
              </p>
            </div>

            <div className="grid gap-1">
              <label
                htmlFor={darkThemeSelectId}
                className="text-body font-medium"
              >
                다크 테마 프리셋
              </label>
              <div className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-2">
                <select
                  id={darkThemeSelectId}
                  className={SELECT_CLASS}
                  value={view.darkTheme}
                  onChange={(event) =>
                    view.setView({
                      darkTheme: event.currentTarget.value as DarkThemeId,
                    })
                  }
                >
                  <option value="default">톤 기본 다크</option>
                  {Object.entries(darkThemes).map(([id, palette]) => (
                    <option key={id} value={id}>
                      {palette.name}
                    </option>
                  ))}
                </select>
                <span
                  aria-hidden="true"
                  className="flex h-8 items-center gap-1.5 rounded-md border px-2"
                  style={{
                    backgroundColor:
                      darkPalette?.background ?? tonePreview.darkBackground,
                    color:
                      darkPalette?.foreground ?? tonePreview.darkForeground,
                  }}
                >
                  <span
                    className="size-3 rounded-sm border"
                    style={{
                      backgroundColor:
                        darkPalette?.surface ?? tonePreview.darkSurface,
                      borderColor: darkPalette?.input ?? tonePreview.darkInput,
                    }}
                  />
                  <span className="text-meta font-mono font-semibold">Aa</span>
                  <span
                    className="size-2.5 rounded-sm"
                    style={{
                      backgroundColor:
                        darkPalette?.accent ?? tonePreview.darkPrimary,
                    }}
                  />
                </span>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="text-body flex items-center gap-2.5 font-medium">
                <span>강조 색상</span>
                <input
                  ref={accentInputRef}
                  type="color"
                  value={resolvedAccent}
                  onChange={(event) =>
                    view.setView({ accent: event.currentTarget.value })
                  }
                  className="focus-visible:outline-ring size-8 cursor-pointer rounded-sm border bg-transparent focus-visible:outline-2"
                />
              </label>
              {view.accent !== 'default' && (
                <Button
                  type="button"
                  variant="outline"
                  size="compact"
                  onClick={() => {
                    view.setView({ accent: 'default' });
                    accentInputRef.current?.focus();
                  }}
                >
                  테마 기본색 사용
                </Button>
              )}
            </div>

            <RangeRow
              label="인터페이스 배율"
              value={view.uiScale}
              unit="%"
              {...ranges.uiScale}
              onChange={(uiScale) => view.setView({ uiScale })}
            />
          </SectionCard>

          <SectionCard
            title="글자와 읽기"
            description="앱 전체·채팅·작성란·OpenUI가 단일 기준 글자 크기와 글꼴을 따릅니다."
            action={groupResetButton(TEXT_DEFAULTS, '기본값 복원')}
          >
            <div className="grid min-w-0 gap-2">
              <label htmlFor={fontSelectId} className="text-body font-medium">
                앱 글꼴
              </label>
              <select
                id={fontSelectId}
                className={SELECT_CLASS}
                value={showCustomFontInput ? 'custom' : view.uiFont}
                onChange={(event) => {
                  const selected = event.currentTarget.value;
                  if (selected === 'custom') {
                    setEditingCustomFont(true);
                    setCustomFontDraft(isBuiltinFont ? '' : view.uiFont);
                  } else {
                    setEditingCustomFont(false);
                    view.setView({ uiFont: selected });
                  }
                }}
              >
                {BUILTIN_FONTS.map((font) => (
                  <option key={font.value} value={font.value}>
                    {font.label}
                  </option>
                ))}
                <option value="custom">설치된 글꼴 직접 입력…</option>
              </select>

              {showCustomFontInput && (
                <div className="flex min-w-0 flex-wrap items-end gap-1.5">
                  <label
                    htmlFor={customFontId}
                    className="text-meta min-w-0 flex-[1_1_10rem]"
                  >
                    글꼴 이름
                    <Input
                      id={customFontId}
                      value={customFontDraft}
                      maxLength={80}
                      placeholder="예: IBM Plex Sans KR"
                      className="mt-1"
                      onChange={(event) =>
                        setCustomFontDraft(event.target.value)
                      }
                      onKeyDown={(event) => {
                        if (
                          event.key === 'Enter' &&
                          !event.nativeEvent.isComposing
                        ) {
                          event.preventDefault();
                          const next = customFontDraft.trim();
                          if (isWorkspaceFont(next)) {
                            view.setView({ uiFont: next });
                            setEditingCustomFont(false);
                          }
                        }
                      }}
                    />
                  </label>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={!isWorkspaceFont(customFontDraft)}
                    onClick={() => {
                      const next = customFontDraft.trim();
                      if (isWorkspaceFont(next)) {
                        view.setView({ uiFont: next });
                        setEditingCustomFont(false);
                      }
                    }}
                  >
                    적용
                  </Button>
                </div>
              )}
            </div>

            <div className="grid gap-1.5">
              <p className="text-body font-medium">글자 크기 프리셋</p>
              <div
                role="group"
                aria-label="글자 크기 프리셋"
                className="flex flex-wrap gap-1.5"
              >
                {TEXT_PRESETS.map((preset) => {
                  const active = view.baseSize === preset.size;
                  return (
                    <Button
                      key={preset.id}
                      type="button"
                      size="compact"
                      variant={active ? 'secondary' : 'outline'}
                      aria-pressed={active}
                      onClick={() => view.setView({ baseSize: preset.size })}
                    >
                      {preset.label}
                    </Button>
                  );
                })}
              </div>
            </div>

            <RangeRow
              label="기준 글자 크기"
              value={view.baseSize}
              unit="px"
              {...ranges.baseSize}
              onChange={(baseSize) => view.setView({ baseSize })}
            />
            <RangeRow
              label="채팅 줄 간격"
              value={view.chatLineHeight}
              unit="%"
              {...ranges.chatLineHeight}
              onChange={(chatLineHeight) => view.setView({ chatLineHeight })}
            />

            <div className="border-border bg-muted/50 rounded-card border p-2.5">
              <p className="text-meta text-muted-foreground mb-1">미리보기</p>
              <p className="text-chat-content text-foreground">
                에이전트 응답과 AI가 만든 화면이 같은 기준 글자 크기와 줄
                간격으로 정렬됩니다.
              </p>
            </div>

            <RangeRow
              label="읽기 컬럼 너비"
              value={view.readingWidth}
              unit="px"
              disabled={view.readingFullWidth}
              {...ranges.readingWidth}
              onChange={(readingWidth) => view.setView({ readingWidth })}
            />
            <label className="text-body flex cursor-pointer items-center gap-2">
              <input
                type="checkbox"
                checked={view.readingFullWidth}
                onChange={(event) =>
                  view.setView({
                    readingFullWidth: event.currentTarget.checked,
                  })
                }
              />
              <span>채팅 전체 너비 사용</span>
            </label>
          </SectionCard>

          <SectionCard
            title="목록 배치"
            action={groupResetButton(LIST_DEFAULTS, '기본값 복원')}
          >
            <RangeRow
              label="대화 목록 너비"
              value={view.roomWidth}
              unit="px"
              {...ranges.roomWidth}
              onChange={(roomWidth) => view.setView({ roomWidth })}
            />
            <RangeRow
              label="목록 행 높이"
              value={view.density}
              unit="px"
              {...ranges.density}
              onChange={(density) => view.setView({ density })}
            />
          </SectionCard>
        </div>
      </aside>
    </>
  );
}
