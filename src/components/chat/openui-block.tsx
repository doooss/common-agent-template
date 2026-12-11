'use client';

import {
  Component,
  useCallback,
  useState,
  type ErrorInfo,
  type ReactNode,
} from 'react';
import {
  BuiltinActionType,
  Renderer,
  type ActionEvent,
} from '@openuidev/react-lang';
import { Code2, Eye, RotateCcw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { CopyButton } from './copy-button';
import { OpenUIToneTheme } from './openui-tone-theme';
import {
  zoomableOpenuiChatLibrary,
  zoomableOpenuiLibrary,
} from './openui-zoomable-library';

interface OpenUIBlockProps {
  code: string;
  libraryKind: 'chat' | 'standard';
  isStreaming: boolean;
  /** 생성이 중단 · 실패해 블록이 닫히지 않음 — 부분 결과로 관대하게 렌더하고 표시한다 */
  interrupted?: boolean;
  onActionMessage?: (message: string) => void;
}

interface BoundaryProps {
  resetKey: string;
  onShowSource: () => void;
  children: ReactNode;
}

interface BoundaryState {
  error: Error | null;
  prevResetKey: string;
}

class OpenUIErrorBoundary extends Component<BoundaryProps, BoundaryState> {
  constructor(props: BoundaryProps) {
    super(props);
    this.state = { error: null, prevResetKey: props.resetKey };
  }

  static getDerivedStateFromError(error: Error): Partial<BoundaryState> {
    return { error };
  }

  static getDerivedStateFromProps(
    props: BoundaryProps,
    state: BoundaryState,
  ): Partial<BoundaryState> | null {
    if (props.resetKey !== state.prevResetKey) {
      return { error: null, prevResetKey: props.resetKey };
    }
    return null;
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error(
      'OpenUI surface failed to render',
      error,
      info.componentStack,
    );
  }

  render() {
    if (this.state.error) {
      return (
        <div className="text-status-danger border-status-danger/30 bg-status-danger/10 text-meta flex flex-wrap items-center justify-between gap-2 rounded-md border px-3 py-2">
          <span>
            AI가 만든 화면을 표시하지 못했습니다: {this.state.error.message}
          </span>
          <div className="flex items-center gap-1">
            <Button
              type="button"
              variant="outline"
              size="compact"
              onClick={() => this.setState({ error: null })}
            >
              <RotateCcw className="size-3" aria-hidden="true" />
              <span>다시 시도</span>
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="compact"
              onClick={this.props.onShowSource}
            >
              <Code2 className="size-3" aria-hidden="true" />
              <span>DSL 보기</span>
            </Button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

const MAX_FORM_SUMMARY_CHARS = 500;

function formatFieldValue(value: unknown): string {
  if (Array.isArray(value)) {
    return value.map((item) => formatFieldValue(item)).join(', ');
  }
  if (value && typeof value === 'object') {
    try {
      return JSON.stringify(value);
    } catch {
      return '';
    }
  }
  return String(value);
}

export function summarizeFormState(
  formState: Record<string, unknown> | undefined,
): string {
  if (!formState || Object.keys(formState).length === 0) return '';
  const pairs: string[] = [];
  for (const [key, entry] of Object.entries(formState)) {
    if (entry && typeof entry === 'object' && !Array.isArray(entry)) {
      for (const [field, fieldData] of Object.entries(
        entry as Record<string, unknown>,
      )) {
        const value =
          fieldData && typeof fieldData === 'object' && 'value' in fieldData
            ? (fieldData as { value: unknown }).value
            : fieldData;
        if (
          value !== undefined &&
          value !== '' &&
          (!Array.isArray(value) || value.length > 0)
        ) {
          pairs.push(`${field}: ${formatFieldValue(value)}`);
        }
      }
    } else if (entry !== undefined && entry !== '') {
      pairs.push(`${key}: ${formatFieldValue(entry)}`);
    }
  }
  if (pairs.length === 0) return '';
  const joined = pairs.join(' · ');
  const capped =
    joined.length > MAX_FORM_SUMMARY_CHARS
      ? `${joined.slice(0, MAX_FORM_SUMMARY_CHARS)}…`
      : joined;
  return `\n\n[입력 값] ${capped}`;
}

export function isSafeExternalUrl(raw: unknown): raw is string {
  if (typeof raw !== 'string') return false;
  try {
    const parsed = new URL(raw);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

export function OpenUIBlock({
  code,
  libraryKind,
  isStreaming,
  interrupted = false,
  onActionMessage,
}: OpenUIBlockProps) {
  const [showSource, setShowSource] = useState(false);
  const library =
    libraryKind === 'standard'
      ? zoomableOpenuiLibrary
      : zoomableOpenuiChatLibrary;

  const handleAction = useCallback(
    (event: ActionEvent) => {
      if (event.type === BuiltinActionType.OpenUrl) {
        const url = event.params?.url;
        if (isSafeExternalUrl(url)) {
          window.open(url, '_blank', 'noopener,noreferrer');
        }
        return;
      }

      const prompt = (event.humanFriendlyMessage || '').trim();
      const formSummary = summarizeFormState(event.formState);
      const nextMessage = `${prompt || '선택한 액션을 실행해줘'}${formSummary}`;
      onActionMessage?.(nextMessage);
    },
    [onActionMessage],
  );

  return (
    /* Dashed frame + explicit label distinguish agent-generated UI from the app's own chrome (Pooka design system). */
    <div
      data-openui-surface
      className="border-foreground/15 rounded-card my-2 min-w-0 border border-dashed p-2.5"
    >
      <div className="mb-2 flex items-center justify-between gap-2 px-0.5">
        <span className="text-muted-foreground text-meta">
          AI가 만든 화면
          {isStreaming ? ' · 생성 중' : interrupted ? ' · 중단됨' : ''}
        </span>
        <div className="flex items-center gap-1">
          <CopyButton text={code} />
          <Button
            type="button"
            variant="ghost"
            size="compact"
            onClick={() => setShowSource((prev) => !prev)}
            aria-pressed={showSource}
            className="text-muted-foreground"
          >
            {showSource ? (
              <Eye className="size-3.5" aria-hidden="true" />
            ) : (
              <Code2 className="size-3.5" aria-hidden="true" />
            )}
            <span>{showSource ? '화면 보기' : 'DSL 보기'}</span>
          </Button>
        </div>
      </div>

      {showSource ? (
        <pre className="border-border bg-muted text-body overflow-x-auto rounded-md border p-3 font-mono leading-relaxed">
          {code}
        </pre>
      ) : (
        <OpenUIErrorBoundary
          resetKey={`${libraryKind}:${isStreaming || interrupted ? '1' : '0'}:${code}`}
          onShowSource={() => setShowSource(true)}
        >
          <div className="openui-surface text-chat-content min-w-0">
            <OpenUIToneTheme>
              <Renderer
                library={library}
                response={code}
                isStreaming={isStreaming || interrupted}
                onAction={handleAction}
              />
            </OpenUIToneTheme>
          </div>
        </OpenUIErrorBoundary>
      )}
    </div>
  );
}
