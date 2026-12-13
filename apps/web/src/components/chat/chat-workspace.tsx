'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowDown,
  Menu,
  PanelLeftOpen,
  SlidersHorizontal,
  SquarePen,
  X,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { ControlTooltip } from '@/components/ui/tooltip';
import { ThemeToggle } from '@/components/theme/theme-toggle';
import { moveDraft, NEW_CONVERSATION_DRAFT } from '@/lib/composer-draft';
import {
  SERVER_AGUI_URL,
  useChatStore,
  type StorageMode,
} from '@/stores/chat-store';
import {
  useWorkspaceViewStore,
  workspaceViewDefaults,
  workspaceViewRanges,
} from '@/stores/workspace-view-store';
import { ConversationSidebar } from './conversation-sidebar';
import { PaneDivider } from './pane-divider';
import { ChatEmptyState } from './chat-empty-state';
import { MessageItem } from './message-item';
import { ChatInput } from './chat-input';
import { PlanDock } from './plan-dock';
import { AppearancePanel } from '@/components/settings/appearance-panel';
import styles from './conversation-layout.module.css';

const APP_NAME = process.env.NEXT_PUBLIC_APP_NAME?.trim() || 'Agent Studio';
const BOTTOM_PIN_THRESHOLD_PX = 64;

interface ChatWorkspaceProps {
  /** 대화 저장 위치 — 서버 설정(AGENT_BACKEND)에서 온다. 없으면 클라이언트가 묻는다 */
  storage?: StorageMode;
}

export function ChatWorkspace({ storage: initialStorage }: ChatWorkspaceProps) {
  const {
    conversations,
    activeConversationId,
    isStreaming,
    storage,
    notice,
    loadingConversationId,
    connect,
    refreshConversations,
    dismissNotice,
    answerApprovals,
    startNewChat,
    selectConversation,
    renameConversation,
    deleteConversation,
    sendMessage,
    regenerateLastResponse,
    stopStreaming,
    remoteLiveMessageIds,
  } = useChatStore();

  const roomWidth = useWorkspaceViewStore((state) => state.roomWidth);
  const sidebarCollapsed = useWorkspaceViewStore(
    (state) => state.sidebarCollapsed,
  );
  const configuredAguiUrl = useWorkspaceViewStore((state) => state.aguiUrl);
  // 서버 저장 대화는 이 앱의 AG-UI 경로로만 보낸다(src/stores/chat-store.ts)
  const aguiUrl = storage === 'server' ? SERVER_AGUI_URL : configuredAguiUrl;
  const setView = useWorkspaceViewStore((state) => state.setView);

  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);
  const [appearanceOpen, setAppearanceOpen] = useState(false);

  // 위로 스크롤해 아래 고정이 풀리면 "최신으로" 버튼을 띄운다 — 고정 여부가 바뀔 때만 갱신해 스크롤마다 다시 그리지 않는다
  const [showJumpToLatest, setShowJumpToLatest] = useState(false);
  const composerColumnRef = useRef<HTMLDivElement>(null);
  const mainScrollRef = useRef<HTMLElement>(null);
  const scrollEndRef = useRef<HTMLDivElement>(null);
  const pinnedToBottomRef = useRef(true);
  const mobileMenuOpenerRef = useRef<HTMLButtonElement>(null);
  const expandSidebarButtonRef = useRef<HTMLButtonElement>(null);
  const collapseSidebarButtonRef = useRef<HTMLButtonElement>(null);
  const appearanceOpenerRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    connect(initialStorage);
  }, [connect, initialStorage]);

  const closeMobileSidebar = useCallback(() => {
    setMobileSidebarOpen(false);
    requestAnimationFrame(() =>
      mobileMenuOpenerRef.current?.focus({ preventScroll: true }),
    );
  }, []);

  useEffect(() => {
    const media = window.matchMedia('(min-width: 768px)');
    const onChange = () => {
      if (media.matches) setMobileSidebarOpen(false);
    };
    onChange();
    media.addEventListener('change', onChange);
    return () => media.removeEventListener('change', onChange);
  }, []);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'b') {
        event.preventDefault();
        if (window.matchMedia('(min-width: 768px)').matches) {
          const nextCollapsed =
            !useWorkspaceViewStore.getState().sidebarCollapsed;
          setView({ sidebarCollapsed: nextCollapsed });
          requestAnimationFrame(() => {
            if (nextCollapsed) {
              expandSidebarButtonRef.current?.focus({ preventScroll: true });
            } else {
              collapseSidebarButtonRef.current?.focus({ preventScroll: true });
            }
          });
        } else {
          setMobileSidebarOpen((prev) => {
            if (prev) {
              requestAnimationFrame(() =>
                mobileMenuOpenerRef.current?.focus({ preventScroll: true }),
              );
            }
            return !prev;
          });
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [setView]);

  const activeConversation =
    conversations.find((c) => c.id === activeConversationId) ?? null;
  const messages = activeConversation?.messages ?? [];
  const lastMessage = messages[messages.length - 1];
  // 지금 작업의 계획 — 마지막 응답이 보낸 계획만. 새 질문에 계획이 없으면 이전 계획은 내린다
  const plan = messages.findLast((m) => m.role === 'assistant')?.plan;
  const lastPartSignature = lastMessage
    ? lastMessage.parts
        .map((part) =>
          part.type === 'tool'
            ? `${part.id}:${part.toolCall.status}:${part.toolCall.rawArgs.length}:${part.toolCall.result?.length ?? 0}`
            : `${part.id}:${part.content.length}`,
        )
        .join('|')
    : '';

  useEffect(() => {
    pinnedToBottomRef.current = true;
    setShowJumpToLatest(false);
  }, [activeConversationId]);

  useEffect(() => {
    if (!pinnedToBottomRef.current) return;
    const container = mainScrollRef.current;
    if (container) {
      container.scrollTop = container.scrollHeight;
    } else {
      scrollEndRef.current?.scrollIntoView({ behavior: 'auto', block: 'end' });
    }
  }, [messages.length, lastMessage?.content, lastPartSignature, isStreaming]);

  const handleMainScroll = useCallback(() => {
    const container = mainScrollRef.current;
    if (!container) return;
    const distanceFromBottom =
      container.scrollHeight - container.scrollTop - container.clientHeight;
    const pinned = distanceFromBottom <= BOTTOM_PIN_THRESHOLD_PX;
    pinnedToBottomRef.current = pinned;
    setShowJumpToLatest(!pinned);
  }, []);

  // 아래에 다시 고정한다 — 버튼도 바로 숨겨 다음 스크롤 이벤트까지 남지 않게
  const pinToBottom = useCallback(() => {
    pinnedToBottomRef.current = true;
    setShowJumpToLatest(false);
  }, []);

  // 누른 버튼이 사라질 때 키보드 포커스를 입력창으로 옮긴다
  const focusComposer = useCallback(() => {
    composerColumnRef.current
      ?.querySelector('textarea')
      ?.focus({ preventScroll: true });
  }, []);

  const jumpToLatest = useCallback(() => {
    pinToBottom();
    const container = mainScrollRef.current;
    if (container) container.scrollTop = container.scrollHeight;
    focusComposer();
  }, [pinToBottom, focusComposer]);

  // 창 · 사이드바 크기가 바뀌면 스크롤 이벤트 없이 바닥과의 거리가 바뀐다 — 고정 중이면 다시 바닥으로, 아니면 다시 잰다
  useEffect(() => {
    const container = mainScrollRef.current;
    if (!container || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => {
      if (pinnedToBottomRef.current)
        container.scrollTop = container.scrollHeight;
      else handleMainScroll();
    });
    observer.observe(container);
    return () => observer.disconnect();
  }, [handleMainScroll]);

  const handleSend = useCallback(
    (content: string) => {
      pinToBottom();
      sendMessage(content);
    },
    [pinToBottom, sendMessage],
  );

  // 추천 프롬프트는 입력창을 거치지 않고 새 대화를 만든다 — 쓰던 초안을 그 대화로 옮겨 입력창에 남긴다
  const handleSelectPrompt = useCallback(
    (content: string) => {
      const wasNew = useChatStore.getState().activeConversationId === null;
      handleSend(content);
      const id = useChatStore.getState().activeConversationId;
      if (wasNew && id) moveDraft(NEW_CONVERSATION_DRAFT, id);
    },
    [handleSend],
  );

  const handleRegenerate = useCallback(() => {
    pinToBottom();
    regenerateLastResponse();
  }, [pinToBottom, regenerateLastResponse]);

  const handleAnswerApprovals = useCallback(
    (messageId: string, answers: Record<string, boolean>) => {
      pinToBottom();
      answerApprovals(messageId, answers);
    },
    [pinToBottom, answerApprovals],
  );

  const loadingHistory =
    activeConversationId !== null &&
    loadingConversationId === activeConversationId &&
    messages.length === 0;

  const headerTitle = activeConversation?.title ?? '새 대화';

  return (
    <div
      data-app-frame
      className={`${styles.layout} flex h-dvh min-h-0 min-w-0 overflow-clip`}
    >
      {(!sidebarCollapsed || mobileSidebarOpen) && (
        <ConversationSidebar
          appName={APP_NAME}
          conversations={conversations}
          activeConversationId={activeConversationId}
          width={roomWidth}
          mobileOpen={mobileSidebarOpen}
          collapseButtonRef={collapseSidebarButtonRef}
          onCloseMobile={closeMobileSidebar}
          onCollapse={() => {
            setView({ sidebarCollapsed: true });
            requestAnimationFrame(() =>
              expandSidebarButtonRef.current?.focus({ preventScroll: true }),
            );
          }}
          onNewChat={startNewChat}
          onSelect={selectConversation}
          onRename={renameConversation}
          onDelete={deleteConversation}
        />
      )}

      {!sidebarCollapsed && (
        <div className="hidden md:flex">
          <PaneDivider
            label="대화 목록 너비 조절"
            controls="workspace-conversations"
            value={roomWidth}
            min={workspaceViewRanges.roomWidth.min}
            max={workspaceViewRanges.roomWidth.max}
            defaultWidth={workspaceViewDefaults.roomWidth}
            onResize={(nextWidth) => setView({ roomWidth: nextWidth })}
          />
        </div>
      )}

      <div className="flex min-h-0 min-w-0 flex-1 overflow-clip">
        <section
          aria-label="에이전트 대화"
          className={`${styles.readingRegion} flex min-h-0 min-w-0 flex-1 flex-col`}
        >
          <header
            className={`${styles.toolbar} flex shrink-0 items-center justify-between gap-2 px-3`}
          >
            <div className="flex min-w-0 items-center gap-1.5">
              <Button
                ref={mobileMenuOpenerRef}
                type="button"
                variant="ghost"
                size="icon-sm"
                onClick={() => setMobileSidebarOpen(true)}
                aria-label="대화 목록 열기"
                className="md:hidden"
              >
                <Menu aria-hidden="true" />
              </Button>

              {sidebarCollapsed && (
                <>
                  <ControlTooltip label="사이드바 펼치기 (⌘B)">
                    <Button
                      ref={expandSidebarButtonRef}
                      type="button"
                      variant="ghost"
                      size="icon-sm"
                      onClick={() => {
                        setView({ sidebarCollapsed: false });
                        requestAnimationFrame(() =>
                          collapseSidebarButtonRef.current?.focus({
                            preventScroll: true,
                          }),
                        );
                      }}
                      aria-label="사이드바 펼치기"
                      className="hidden md:inline-flex"
                    >
                      <PanelLeftOpen aria-hidden="true" />
                    </Button>
                  </ControlTooltip>
                  <ControlTooltip label="새 대화">
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-sm"
                      onClick={startNewChat}
                      aria-label="새 대화"
                      className="hidden md:inline-flex"
                    >
                      <SquarePen aria-hidden="true" />
                    </Button>
                  </ControlTooltip>
                </>
              )}

              <h1
                data-chat-room-heading
                tabIndex={-1}
                className="text-heading text-foreground min-w-0 truncate outline-none"
                title={headerTitle}
              >
                {headerTitle}
              </h1>
            </div>

            <div className="flex shrink-0 items-center gap-1">
              <Badge
                variant="outline"
                title={aguiUrl}
                className="hidden max-w-[14rem] truncate font-mono sm:inline-flex"
              >
                {aguiUrl}
              </Badge>
              <ThemeToggle variant="icon" />
              <ControlTooltip label="화면 및 AG-UI 설정">
                <Button
                  ref={appearanceOpenerRef}
                  type="button"
                  variant={appearanceOpen ? 'secondary' : 'ghost'}
                  size="icon-sm"
                  onClick={() => setAppearanceOpen((prev) => !prev)}
                  aria-label="화면 및 AG-UI 설정"
                  aria-expanded={appearanceOpen}
                >
                  <SlidersHorizontal aria-hidden="true" />
                </Button>
              </ControlTooltip>
            </div>
          </header>

          <main
            ref={mainScrollRef}
            onScroll={handleMainScroll}
            aria-label="대화 내용"
            className={`${styles.scrollGutter} flex min-h-0 flex-1 scrollbar-thin flex-col overflow-y-auto`}
          >
            <div
              data-reading-column="messages"
              className={`${styles.readingColumn} flex min-h-full flex-col py-4`}
            >
              {loadingHistory ? (
                <p
                  role="status"
                  className="text-muted-foreground text-body m-auto"
                >
                  대화를 불러오는 중...
                </p>
              ) : messages.length === 0 ? (
                <ChatEmptyState
                  appName={APP_NAME}
                  aguiUrl={aguiUrl}
                  onSelectPrompt={handleSelectPrompt}
                />
              ) : (
                <div className="divide-workspace-divider/50 flex-1 divide-y">
                  {messages.map((message, index) => (
                    <MessageItem
                      key={message.id}
                      message={
                        // 다른 탭이 아직 생성 중 — 저장된 빈 · 중단 표시 대신 생성 중으로 보이고 다시 생성을 막는다
                        remoteLiveMessageIds.includes(message.id)
                          ? { ...message, isStreaming: true, error: undefined }
                          : message
                      }
                      canRegenerate={
                        // 서버 저장 대화는 apps/api 가 이력을 가져 지난 응답을 되돌릴 수 없다
                        storage === 'local' &&
                        !isStreaming &&
                        message.role === 'assistant' &&
                        index === messages.length - 1 &&
                        !remoteLiveMessageIds.includes(message.id)
                      }
                      onRegenerate={handleRegenerate}
                      onActionMessage={handleSend}
                      canAnswerApprovals={!isStreaming}
                      onAnswerApprovals={handleAnswerApprovals}
                    />
                  ))}
                  <div ref={scrollEndRef} />
                </div>
              )}
            </div>
          </main>

          <footer
            data-workspace-footer="chat"
            className={`${styles.chatFooter} relative z-10 shrink-0 overflow-visible py-3`}
          >
            <div
              ref={composerColumnRef}
              data-reading-column="composer"
              className={`${styles.readingColumn} relative`}
            >
              {showJumpToLatest && messages.length > 0 && (
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={jumpToLatest}
                  className="shadow-menu absolute -top-11 left-1/2 z-20 -translate-x-1/2 gap-1.5 rounded-full border"
                >
                  <ArrowDown className="size-3.5" aria-hidden="true" />
                  {isStreaming ? '최신 응답으로' : '최신으로'}
                </Button>
              )}
              {notice && (
                <div
                  role="alert"
                  className="border-status-danger/30 bg-status-danger/10 text-status-danger text-body rounded-card mb-2 flex items-start gap-2 border px-3 py-2"
                >
                  <AlertCircle
                    className="mt-0.5 size-4 shrink-0"
                    aria-hidden="true"
                  />
                  <span className="min-w-0 flex-1 wrap-anywhere">{notice}</span>
                  <Button
                    type="button"
                    variant="ghost"
                    size="compact"
                    onClick={refreshConversations}
                  >
                    다시 시도
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    onClick={dismissNotice}
                    aria-label="알림 닫기"
                  >
                    <X aria-hidden="true" />
                  </Button>
                </div>
              )}
              {plan && plan.length > 0 && (
                <PlanDock
                  key={activeConversationId ?? 'new'}
                  plan={plan}
                  running={isStreaming}
                  onDismiss={focusComposer}
                />
              )}
              <ChatInput
                onSend={handleSend}
                onStop={stopStreaming}
                onNewChat={startNewChat}
                isStreaming={isStreaming}
                draftKey={activeConversationId ?? NEW_CONVERSATION_DRAFT}
              />
            </div>
          </footer>
        </section>

        {appearanceOpen && (
          <AppearancePanel
            openerRef={appearanceOpenerRef}
            onClose={() => setAppearanceOpen(false)}
          />
        )}
      </div>
    </div>
  );
}
