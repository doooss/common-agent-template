'use client';

import { useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  Ellipsis,
  MessageSquare,
  PanelLeftClose,
  Pencil,
  Search,
  Sparkles,
  SquarePen,
  Trash2,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { ControlTooltip } from '@/components/ui/tooltip';
import { cn, formatRelativeTime } from '@/lib/utils';
import type { Conversation } from '@/types/chat';
import styles from './conversation-layout.module.css';

const FOCUSABLE_SELECTOR =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

interface ConversationRowProps {
  conversation: Conversation;
  isActive: boolean;
  onSelect: () => void;
  onRename: (title: string) => void;
  onDelete: () => void;
}

function ConversationRow({
  conversation,
  isActive,
  onSelect,
  onRename,
  onDelete,
}: ConversationRowProps) {
  const timeId = useId();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(conversation.title);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const menuRef = useRef<HTMLButtonElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (editing) {
      inputRef.current?.focus();
      inputRef.current?.select();
    }
  }, [editing]);

  const finishRename = (save: boolean, restoreFocus: boolean) => {
    const trimmed = draft.trim();
    if (save && trimmed && trimmed !== conversation.title) {
      onRename(trimmed);
    }
    setEditing(false);
    if (restoreFocus) {
      requestAnimationFrame(() =>
        menuRef.current?.focus({ preventScroll: true }),
      );
    }
  };

  return (
    <>
      <div
        className={cn(
          styles.roomRow,
          'relative grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center rounded-md pr-0.5',
          isActive
            ? 'bg-accent text-accent-foreground'
            : 'text-foreground hover:bg-muted',
        )}
        data-selected={isActive || undefined}
      >
        {editing ? (
          <Input
            ref={inputRef}
            aria-label="대화 이름 변경"
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            onBlur={() => finishRename(true, false)}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing || event.keyCode === 229)
                return;
              if (event.key === 'Enter') {
                event.preventDefault();
                event.stopPropagation();
                finishRename(true, true);
              } else if (event.key === 'Escape') {
                event.preventDefault();
                event.stopPropagation();
                setDraft(conversation.title);
                finishRename(false, true);
              }
            }}
            className="min-h-control-compact px-2"
          />
        ) : (
          <button
            type="button"
            aria-current={isActive ? 'page' : undefined}
            aria-label={conversation.title}
            aria-describedby={timeId}
            onClick={onSelect}
            className={cn(
              styles.roomAction,
              'text-body grid min-w-0 grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-2 rounded-md py-1 pr-1 pl-2 text-left',
              isActive && 'font-semibold',
            )}
          >
            <MessageSquare
              className="text-muted-foreground size-3.5 shrink-0"
              aria-hidden="true"
            />
            <span className="min-w-0 truncate">{conversation.title}</span>
            <span
              id={timeId}
              className="text-muted-foreground text-meta shrink-0 font-normal tabular-nums"
            >
              {formatRelativeTime(conversation.updatedAt)}
            </span>
          </button>
        )}

        {!editing && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                ref={menuRef}
                type="button"
                variant="ghost"
                size="icon-sm"
                className={cn(styles.rowMenu, 'text-muted-foreground')}
                aria-label={`${conversation.title} 메뉴`}
              >
                <Ellipsis aria-hidden="true" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem
                onSelect={() => {
                  setDraft(conversation.title);
                  setEditing(true);
                }}
              >
                <Pencil aria-hidden="true" />
                <span>이름 변경</span>
              </DropdownMenuItem>
              <DropdownMenuItem
                className="text-status-danger focus:text-status-danger"
                onSelect={() => setConfirmOpen(true)}
              >
                <Trash2 aria-hidden="true" />
                <span>삭제</span>
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </div>

      <AlertDialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <AlertDialogContent
          onOpenAutoFocus={(event) => {
            event.preventDefault();
            cancelRef.current?.focus();
          }}
        >
          <AlertDialogHeader>
            <AlertDialogTitle>대화를 삭제할까요?</AlertDialogTitle>
            <AlertDialogDescription>
              &ldquo;{conversation.title}&rdquo; 대화 기록은 브라우저에서 영구
              삭제됩니다.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel ref={cancelRef}>취소</AlertDialogCancel>
            <AlertDialogAction destructive onClick={onDelete}>
              삭제
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

interface ConversationSidebarProps {
  appName: string;
  conversations: Conversation[];
  activeConversationId: string | null;
  width: number;
  mobileOpen: boolean;
  collapseButtonRef?: React.RefObject<HTMLButtonElement | null>;
  onCloseMobile: () => void;
  onCollapse: () => void;
  onNewChat: () => void;
  onSelect: (id: string) => void;
  onRename: (id: string, title: string) => void;
  onDelete: (id: string) => void;
}

export function ConversationSidebar({
  appName,
  conversations,
  activeConversationId,
  width,
  mobileOpen,
  collapseButtonRef,
  onCloseMobile,
  onCollapse,
  onNewChat,
  onSelect,
  onRename,
  onDelete,
}: ConversationSidebarProps) {
  const [query, setQuery] = useState('');
  const drawerRef = useRef<HTMLElement>(null);

  useEffect(() => {
    if (!mobileOpen) return;
    drawerRef.current?.focus({ preventScroll: true });
    const onKeyDown = (event: KeyboardEvent) => {
      if (
        event.key === 'Escape' &&
        !event.defaultPrevented &&
        !event.isComposing
      ) {
        if (document.querySelector('[role="alertdialog"], [role="menu"]'))
          return;
        event.preventDefault();
        onCloseMobile();
        return;
      }
      if (event.key === 'Tab' && drawerRef.current) {
        if (document.querySelector('[role="alertdialog"], [role="menu"]'))
          return;
        const focusables = Array.from(
          drawerRef.current.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR),
        );
        if (focusables.length === 0) return;
        const first = focusables[0]!;
        const last = focusables[focusables.length - 1]!;
        const active = document.activeElement;
        const inside = active !== null && drawerRef.current.contains(active);
        if (event.shiftKey) {
          if (!inside || active === drawerRef.current || active === first) {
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
  }, [mobileOpen, onCloseMobile]);

  const filtered = useMemo(() => {
    const trimmed = query.trim().toLowerCase();
    if (!trimmed) return conversations;
    return conversations.filter(
      (conv) =>
        conv.title.toLowerCase().includes(trimmed) ||
        conv.messages.some((msg) =>
          msg.content.toLowerCase().includes(trimmed),
        ),
    );
  }, [conversations, query]);

  const body = (
    <aside
      ref={mobileOpen ? drawerRef : undefined}
      role={mobileOpen ? 'dialog' : 'complementary'}
      aria-modal={mobileOpen || undefined}
      tabIndex={mobileOpen ? -1 : undefined}
      id="workspace-conversations"
      data-room-width={width}
      aria-label="대화 목록"
      className={cn(
        styles.sidebarSurface,
        styles.roomList,
        'flex h-full min-h-0 shrink-0 flex-col overflow-clip outline-none',
      )}
      style={mobileOpen ? { width: Math.min(width, 320) } : undefined}
    >
      <header
        className={cn(
          styles.toolbar,
          'flex shrink-0 items-center justify-between gap-2 px-3',
        )}
      >
        <div className="flex min-w-0 items-center gap-2">
          <span className="bg-action text-action-foreground flex size-6 shrink-0 items-center justify-center rounded-md">
            <Sparkles className="size-3.5" aria-hidden="true" />
          </span>
          <span className="text-heading truncate">{appName}</span>
        </div>
        <div className="flex shrink-0 items-center gap-0.5">
          <ControlTooltip label="새 대화">
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              onClick={() => {
                onNewChat();
                if (mobileOpen) onCloseMobile();
              }}
              aria-label="새 대화"
            >
              <SquarePen aria-hidden="true" />
            </Button>
          </ControlTooltip>
          <ControlTooltip label="사이드바 접기 (⌘B)">
            <Button
              ref={mobileOpen ? undefined : collapseButtonRef}
              type="button"
              variant="ghost"
              size="icon-sm"
              onClick={mobileOpen ? onCloseMobile : onCollapse}
              aria-label="사이드바 접기"
            >
              <PanelLeftClose aria-hidden="true" />
            </Button>
          </ControlTooltip>
        </div>
      </header>

      <div className="p-2">
        <div className="relative">
          <Search
            className="text-muted-foreground pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2"
            aria-hidden="true"
          />
          <Input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="대화 검색..."
            aria-label="대화 검색"
            className="pl-8"
          />
        </div>
      </div>

      <nav className="min-h-0 flex-1 scrollbar-thin space-y-0.5 overflow-y-auto px-2 pb-3">
        {filtered.length === 0 ? (
          <p className="text-muted-foreground text-meta px-2 py-6 text-center">
            {conversations.length === 0
              ? '아직 저장된 대화가 없습니다.'
              : '검색 결과가 없습니다.'}
          </p>
        ) : (
          filtered.map((conv) => (
            <ConversationRow
              key={conv.id}
              conversation={conv}
              isActive={conv.id === activeConversationId}
              onSelect={() => {
                onSelect(conv.id);
                if (mobileOpen) onCloseMobile();
              }}
              onRename={(title) => onRename(conv.id, title)}
              onDelete={() => onDelete(conv.id)}
            />
          ))
        )}
      </nav>
    </aside>
  );

  if (mobileOpen) {
    return (
      <div className="fixed inset-0 z-40 flex md:hidden">
        <div
          className="bg-scrim fixed inset-0"
          onClick={onCloseMobile}
          aria-hidden="true"
        />
        <div className="relative z-10 h-full max-w-[85vw]">{body}</div>
      </div>
    );
  }

  return <div className="hidden h-full md:flex">{body}</div>;
}
