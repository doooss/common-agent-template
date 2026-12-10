import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AguiStreamCallbacks } from '@/lib/agui-client';

const mockRuns: Array<{
  callbacks: AguiStreamCallbacks;
  abort: ReturnType<typeof vi.fn>;
}> = [];

let syncErrorOnce: string | null = null;
let syncThrowOnce = false;

vi.mock('@/lib/agui-client', () => ({
  startAguiTurn: vi.fn(({ callbacks }: { callbacks: AguiStreamCallbacks }) => {
    if (syncThrowOnce) {
      syncThrowOnce = false;
      throw new Error('boom');
    }
    if (syncErrorOnce) {
      const msg = syncErrorOnce;
      syncErrorOnce = null;
      callbacks.onError(msg);
      return { abort: vi.fn(), done: Promise.resolve() };
    }
    const abort = vi.fn(() => {
      callbacks.onFinish('aborted');
    });
    mockRuns.push({ callbacks, abort });
    return { abort, done: Promise.resolve() };
  }),
}));

import { loadDraft, saveDraft } from '@/lib/composer-draft';
import { normalizeStoredConversations, useChatStore } from './chat-store';

describe('chat-store', () => {
  beforeEach(() => {
    // 이전 테스트가 남긴 pagehide/beforeunload 상태를 되돌린다
    window.dispatchEvent(
      new PageTransitionEvent('pageshow', { persisted: true }),
    );
    // 먼저 멈춘다 — 이전 테스트 실행의 onFinish 저장이 비운 저장소를 다시 채우지 않게
    useChatStore.getState().stopStreaming();
    mockRuns.length = 0;
    window.localStorage.clear();
    useChatStore.setState({
      conversations: [],
      activeConversationId: null,
      hydrated: false,
      isStreaming: false,
    });
  });

  it('keeps streaming state when re-selecting active conversation or deleting another conversation', () => {
    const store = useChatStore.getState();
    store.sendMessage('첫 번째 대화');
    const firstId = useChatStore.getState().activeConversationId!;
    mockRuns[0]!.callbacks.onFinish('completed');

    useChatStore.getState().startNewChat();
    useChatStore.getState().sendMessage('두 번째 대화');
    const secondId = useChatStore.getState().activeConversationId!;
    expect(useChatStore.getState().isStreaming).toBe(true);

    // Re-selecting the active streaming conversation must NOT clear isStreaming
    useChatStore.getState().selectConversation(secondId);
    expect(useChatStore.getState().isStreaming).toBe(true);
    expect(mockRuns[1]!.abort).not.toHaveBeenCalled();

    // Deleting a non-active conversation must NOT clear isStreaming
    useChatStore.getState().deleteConversation(firstId);
    expect(useChatStore.getState().isStreaming).toBe(true);
    expect(mockRuns[1]!.abort).not.toHaveBeenCalled();

    mockRuns[1]!.callbacks.onFinish('completed');
    expect(useChatStore.getState().isStreaming).toBe(false);
  });

  it('on load, prunes drafts of deleted conversations but keeps unlisted ones', () => {
    window.localStorage.setItem(
      'agent-studio.conversations.deleted.v1',
      JSON.stringify(['gone']),
    );
    saveDraft('gone', '지운 대화 초안');
    // 목록을 못 읽었거나 다른 탭이 아직 저장하지 않은 대화의 초안은 남긴다
    saveDraft('other-tab', '다른 탭 초안');
    useChatStore.getState().hydrate();
    expect(loadDraft('gone')).toBe('');
    expect(loadDraft('other-tab')).toBe('다른 탭 초안');
  });

  it('drops the unsent draft of a deleted conversation', () => {
    useChatStore.getState().sendMessage('첫 대화');
    const id = useChatStore.getState().activeConversationId!;
    mockRuns[0]!.callbacks.onFinish('completed');
    saveDraft(id, '보내지 않은 글');
    useChatStore.getState().deleteConversation(id);
    expect(loadDraft(id)).toBe('');
  });

  it('transitions running tool calls to error when stream is aborted', () => {
    useChatStore.getState().sendMessage('지표 조회');
    const run = mockRuns[0]!;
    run.callbacks.onToolCallStart('tc-1', 'fetch_metrics');

    useChatStore.getState().stopStreaming();
    const conv = useChatStore.getState().conversations[0]!;
    const assistant = conv.messages[1]!;
    const toolPart = assistant.parts.find((p) => p.type === 'tool');
    expect(toolPart?.type === 'tool' && toolPart.toolCall.status).toBe('error');
    expect(useChatStore.getState().isStreaming).toBe(false);
  });

  it('keeps the latest plan on the answer and restores it from storage', () => {
    useChatStore.getState().sendMessage('지표 조회');
    const run = mockRuns[0]!;
    run.callbacks.onPlan([{ content: '조회', status: 'in_progress' }]);
    run.callbacks.onPlan([{ content: '조회', status: 'done' }]);
    run.callbacks.onFinish('completed');
    const conv = useChatStore.getState().conversations[0]!;
    expect(conv.messages[1]!.plan).toEqual([
      { content: '조회', status: 'done' },
    ]);
    const [restored] = normalizeStoredConversations([
      {
        ...conv,
        messages: [
          {
            ...conv.messages[1]!,
            plan: [{ content: '조회', status: 'bogus' }],
          },
          { id: 'x', role: 'assistant', content: 'a', plan: 'not a plan' },
        ],
      },
    ]);
    expect(restored!.messages[0]!.plan).toEqual([
      { content: '조회', status: 'pending' },
    ]);
    expect(restored!.messages[1]).not.toHaveProperty('plan');
  });

  it('marks an answer stopped before any text so it can be regenerated', () => {
    useChatStore.getState().sendMessage('질문');
    useChatStore.getState().stopStreaming();

    const assistant = useChatStore.getState().conversations[0]!.messages[1]!;
    expect(assistant.content).toBe('');
    expect(assistant.error).toBeTruthy();
  });

  it('normalizes corrupted localStorage entries safely without throwing', () => {
    const normalized = normalizeStoredConversations([
      null,
      { id: 'bad-no-title' },
      {
        id: 'c1',
        title: '정상 방',
        messages: [
          null,
          { id: 'm-bad-role', role: 'system', content: 'ignored' },
          { id: 'm1', role: 'user', content: '안녕' },
          {
            id: 'm2',
            role: 'assistant',
            content: '응답',
            parts: [
              {
                id: 'p1',
                type: 'tool',
                toolCall: { id: 't1', name: 'search', status: 'running' },
              },
            ],
          },
        ],
      },
    ]);

    expect(normalized).toHaveLength(1);
    expect(normalized[0]!.messages).toHaveLength(2);
    expect(normalized[0]!.messages[0]!.parts).toHaveLength(1);
    const toolPart = normalized[0]!.messages[1]!.parts[0];
    expect(toolPart?.type === 'tool' && toolPart.toolCall.status).toBe('error');
  });

  it('does not soft-lock isStreaming when startAguiTurn fails synchronously', () => {
    syncErrorOnce = '유효하지 않은 URL';
    useChatStore.getState().sendMessage('실패 테스트');

    expect(useChatStore.getState().isStreaming).toBe(false);
    const assistant = useChatStore.getState().conversations[0]!.messages[1]!;
    expect(assistant.error).toBe('유효하지 않은 URL');
    expect(assistant.isStreaming).toBe(false);

    // Subsequent regenerate must not be blocked by a dead activeRun
    useChatStore.getState().regenerateLastResponse();
    expect(useChatStore.getState().isStreaming).toBe(true);
    mockRuns[0]!.callbacks.onFinish('completed');
    expect(useChatStore.getState().isStreaming).toBe(false);
  });

  describe('cross-tab sync', () => {
    const DELETED_KEY = 'agent-studio.conversations.deleted.v1';
    const KEY = 'agent-studio.conversations.v1';
    const conv = (id: string) => ({
      id,
      title: id,
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
      messages: [
        {
          id: `${id}-m`,
          role: 'user',
          content: 'hi',
          parts: [{ id: 'p', type: 'text', content: 'hi' }],
          createdAt: '2026-01-01T00:00:00.000Z',
        },
      ],
    });
    const otherTabWrites = (value: unknown, oldValue?: unknown) =>
      window.dispatchEvent(
        new StorageEvent('storage', {
          key: KEY,
          newValue: JSON.stringify(value),
          oldValue: oldValue === undefined ? null : JSON.stringify(oldValue),
        }),
      );
    const stored = () =>
      JSON.parse(localStorage.getItem(KEY)!) as Array<{
        id: string;
        updatedAt: string;
        messages: Array<{ id: string; content: string }>;
      }>;

    it('keeps messages another tab appended to the conversation this tab is streaming', () => {
      useChatStore.getState().hydrate();
      useChatStore.getState().sendMessage('A asks');
      const liveId = useChatStore.getState().activeConversationId!;
      mockRuns[0]!.callbacks.onTextDelta('A partial');

      const fromB = stored();
      fromB[0]!.messages.push(
        { ...conv('x').messages[0]!, id: 'b-user', content: 'follow-up B' },
        {
          ...conv('x').messages[0]!,
          id: 'b-answer',
          role: 'assistant',
          content: 'B answer',
        } as never,
      );
      otherTabWrites(fromB, stored());

      mockRuns[0]!.callbacks.onTextDelta(' more');
      mockRuns[0]!.callbacks.onFinish('completed');

      const saved = stored().find((c) => c.id === liveId)!;
      expect(saved.messages.map((m) => m.id).slice(-2)).toEqual([
        'b-user',
        'b-answer',
      ]);
      expect(saved.messages[1]!.content).toBe('A partial more');
    });

    it('stops and drops the streaming conversation when another tab deletes it', () => {
      useChatStore.getState().hydrate();
      useChatStore.getState().sendMessage('doomed');
      const liveId = useChatStore.getState().activeConversationId!;
      const before = stored();

      // 다른 탭의 deleteConversation = 삭제 기록 후 목록 저장
      localStorage.setItem(DELETED_KEY, JSON.stringify([liveId]));
      otherTabWrites([], before);

      expect(mockRuns[0]!.abort).toHaveBeenCalled();
      expect(useChatStore.getState().isStreaming).toBe(false);
      expect(useChatStore.getState().conversations).toEqual([]);
      expect(stored()).toEqual([]);
    });

    it('keeps the new streaming conversation when another tab saves a stale list', () => {
      useChatStore.getState().hydrate();
      useChatStore.getState().sendMessage('brand new');
      const liveId = useChatStore.getState().activeConversationId!;

      // 상대 탭이 이 탭의 저장을 아직 못 본 채 자기 목록을 저장 — oldValue 에는 이 탭의 대화가 있다
      otherTabWrites([conv('other')], stored());

      expect(mockRuns[0]!.abort).not.toHaveBeenCalled();
      expect(useChatStore.getState().conversations.map((c) => c.id)).toContain(
        liveId,
      );
    });

    it('yields when another tab regenerated the answer this tab is streaming', () => {
      useChatStore.getState().hydrate();
      useChatStore.getState().sendMessage('q1');
      const fromB = stored();
      // B 가 같은 질문의 응답을 다시 생성: 이 탭의 응답 id 대신 B 의 응답
      fromB[0]!.messages[1] = {
        ...fromB[0]!.messages[1]!,
        id: 'b-asst',
        content: 'B answer',
      };
      otherTabWrites(fromB, stored());

      expect(mockRuns[0]!.abort).toHaveBeenCalled();
      expect(
        useChatStore.getState().conversations[0]!.messages.map((m) => m.id),
      ).toEqual([fromB[0]!.messages[0]!.id, 'b-asst']);
      // 멈춘 실행의 마감이 대체된 사본을 "더 새 것"으로 만들지 않는다
      expect(useChatStore.getState().conversations[0]!.updatedAt).toBe(
        fromB[0]!.updatedAt,
      );
    });

    it('treats localStorage.clear() in another tab as clearing the list', () => {
      useChatStore.getState().hydrate();
      useChatStore.getState().sendMessage('kept while streaming');
      mockRuns[0]!.callbacks.onFinish('completed');
      useChatStore.getState().startNewChat();
      useChatStore.getState().sendMessage('live');
      const liveId = useChatStore.getState().activeConversationId!;

      localStorage.clear();
      window.dispatchEvent(new StorageEvent('storage', { key: null }));

      expect(useChatStore.getState().conversations.map((c) => c.id)).toEqual([
        liveId,
      ]);
    });

    it('picks up conversations another tab saved, so the next save keeps them', () => {
      useChatStore.getState().hydrate();
      useChatStore.getState().sendMessage('local');
      mockRuns[0]!.callbacks.onFinish('completed');
      const localId = useChatStore.getState().activeConversationId!;

      otherTabWrites([
        conv('other'),
        ...JSON.parse(localStorage.getItem(KEY)!),
      ]);

      // 목록은 최근 갱신순
      const ids = useChatStore.getState().conversations.map((c) => c.id);
      expect(ids).toEqual([localId, 'other']);
      expect(useChatStore.getState().activeConversationId).toBe(localId);

      useChatStore.getState().renameConversation(localId, 'renamed');
      const saved = JSON.parse(localStorage.getItem(KEY)!) as { id: string }[];
      expect(saved.map((c) => c.id)).toEqual([localId, 'other']);
    });

    it('keeps the conversation this tab is streaming', () => {
      useChatStore.getState().hydrate();
      useChatStore.getState().sendMessage('streaming');
      const localId = useChatStore.getState().activeConversationId!;

      otherTabWrites([conv('other')]);

      const state = useChatStore.getState();
      expect(state.conversations.map((c) => c.id)).toEqual([localId, 'other']);
      expect(state.isStreaming).toBe(true);
      expect(state.conversations[0]!.messages.at(-1)!.isStreaming).toBe(true);
    });

    it('moves off a conversation another tab deleted', () => {
      useChatStore.getState().hydrate();
      useChatStore.getState().sendMessage('gone soon');
      mockRuns[0]!.callbacks.onFinish('completed');
      const goneId = useChatStore.getState().activeConversationId!;

      localStorage.setItem(DELETED_KEY, JSON.stringify([goneId]));
      otherTabWrites([conv('other')]);

      expect(useChatStore.getState().activeConversationId).toBe('other');
    });

    const LIVE_KEY = 'agent-studio.live.v1';
    const later = '2099-01-01T00:00:00.000Z';
    const answered = (id: string, answer: string, updatedAt: string) => ({
      ...conv(id),
      updatedAt,
      messages: [
        ...conv(id).messages,
        {
          id: `${id}-a`,
          role: 'assistant',
          content: answer,
          parts: [{ id: 'pa', type: 'text', content: answer }],
          createdAt: updatedAt,
        },
      ],
    });

    it('keeps both answers when two tabs finish at the same time (newer copy wins per conversation)', () => {
      localStorage.setItem(
        KEY,
        JSON.stringify([answered('y', '', conv('y').updatedAt)]),
      );
      useChatStore.getState().hydrate();
      useChatStore.getState().startNewChat();
      useChatStore.getState().sendMessage('x question');
      const xId = useChatStore.getState().activeConversationId!;
      // B 가 y 를 끝내고 저장 — 이 탭의 x 는 보낸 시점 사본(빈 응답)
      const fromB = [
        answered('y', 'B answer', later),
        ...stored().filter((c) => c.id === xId),
      ];
      localStorage.setItem(KEY, JSON.stringify(fromB));
      mockRuns[0]!.callbacks.onTextDelta('A answer');
      mockRuns[0]!.callbacks.onFinish('completed');

      const saved = stored();
      expect(saved.find((c) => c.id === 'y')!.messages[1]!.content).toBe(
        'B answer',
      );
      expect(saved.find((c) => c.id === xId)!.messages[1]!.content).toBe(
        'A answer',
      );

      // 뒤늦게 B 의 저장 이벤트가 와도 이 탭의 완료 답을 덮지 않는다.
      // 저장소 복제는 탭 간 비동기 — B 의 낡은 목록이 이 탭의 저장 뒤에 덮어쓴 상태로 이벤트가 온다
      localStorage.setItem(KEY, JSON.stringify(fromB));
      otherTabWrites(fromB);
      // 더 새 사본을 가진 쪽이 다시 저장해 저장소도 수렴한다
      expect(stored().find((c) => c.id === xId)!.messages[1]!.content).toBe(
        'A answer',
      );
      const mem = useChatStore.getState().conversations;
      expect(mem.find((c) => c.id === xId)!.messages[1]!.content).toBe(
        'A answer',
      );
      expect(mem.find((c) => c.id === 'y')!.messages[1]!.content).toBe(
        'B answer',
      );
    });

    it('does not write back when nothing it holds is newer (no ping-pong between tabs)', () => {
      useChatStore.getState().hydrate();
      const list = [conv('a')];
      localStorage.setItem(KEY, JSON.stringify(list));
      const setItem = vi.spyOn(Storage.prototype, 'setItem');
      try {
        otherTabWrites(list);
        otherTabWrites(list);
        expect(setItem.mock.calls.filter(([k]) => k === KEY)).toHaveLength(0);
      } finally {
        setItem.mockRestore();
      }
    });

    it('does not resurrect a deleted conversation from a stale write', () => {
      localStorage.setItem(KEY, JSON.stringify([conv('a'), conv('b')]));
      useChatStore.getState().hydrate();
      useChatStore.getState().deleteConversation('b');

      otherTabWrites([conv('a'), conv('b')]);

      expect(useChatStore.getState().conversations.map((c) => c.id)).toEqual([
        'a',
      ]);
    });

    it('saves a cut-off answer as interrupted, so a reload does not show it as finished', () => {
      useChatStore.getState().hydrate();
      useChatStore.getState().sendMessage('q');
      // 탭이 죽어도(pagehide 없음) 보낸 시점 저장에는 이미 중단 표시가 있다
      expect(stored()[0]!.messages[1]).toMatchObject({
        error: expect.any(String),
      });
      mockRuns[0]!.callbacks.onTextDelta('root = Card([h');
      window.dispatchEvent(new Event('pagehide'));

      const assistant = stored()[0]!.messages[1] as {
        content: string;
        error?: string;
      };
      expect(assistant.content).toBe('root = Card([h');
      expect(assistant.error).toMatch(/중단/);
      // 정상 완료는 표시 없이 저장
      mockRuns[0]!.callbacks.onFinish('completed');
      expect(
        (stored()[0]!.messages[1] as { error?: string }).error,
      ).toBeUndefined();
    });

    it('keeps the interrupted marker when a reload makes the in-flight request fail', () => {
      useChatStore.getState().hydrate();
      useChatStore.getState().sendMessage('q');
      mockRuns[0]!.callbacks.onTextDelta('partial');
      window.dispatchEvent(new Event('pagehide'));
      // 페이지가 내려가며 fetch 가 끊김 → onError('network error')
      mockRuns[0]!.callbacks.onError('network error');
      const assistant = stored()[0]!.messages[1] as { error?: string };
      expect(assistant.error).toMatch(/중단/);
      // 새로고침은 pagehide 전에 요청이 끊길 수 있다 — beforeunload 만 온 상태에서도 중단 표시
      window.dispatchEvent(
        new PageTransitionEvent('pageshow', { persisted: true }),
      );
      useChatStore.getState().sendMessage('q-reload');
      window.dispatchEvent(new Event('beforeunload'));
      mockRuns[1]!.callbacks.onError('network error');
      expect(
        (stored()[0]!.messages.at(-1) as { error?: string }).error,
      ).toMatch(/중단/);
      // bfcache 로 돌아오면 다시 평소대로
      window.dispatchEvent(
        new PageTransitionEvent('pageshow', { persisted: true }),
      );
      useChatStore.getState().sendMessage('q2');
      mockRuns[2]!.callbacks.onError('network error');
      const last = stored()[0]!.messages.at(-1) as { error?: string };
      expect(last.error).toBe('network error');
    });

    it('keeps an agent RUN_ERROR as is even right after beforeunload (mailto link)', () => {
      useChatStore.getState().hydrate();
      useChatStore.getState().sendMessage('q');
      window.dispatchEvent(new Event('beforeunload'));
      mockRuns[0]!.callbacks.onError('backend exploded', 'run');
      const assistant = stored()[0]!.messages[1] as { error?: string };
      expect(assistant.error).toBe('backend exploded');
    });

    it('announces its live answer to other tabs and withdraws it when done', () => {
      useChatStore.getState().hydrate();
      useChatStore.getState().sendMessage('q');
      const assistantId =
        useChatStore.getState().conversations[0]!.messages[1]!.id;
      expect(Object.keys(JSON.parse(localStorage.getItem(LIVE_KEY)!))).toEqual([
        assistantId,
      ]);
      mockRuns[0]!.callbacks.onFinish('completed');
      expect(JSON.parse(localStorage.getItem(LIVE_KEY) ?? '{}')).toEqual({});
    });

    it('does not write back the conversation it is streaming (no ping-pong while two tabs stream)', () => {
      useChatStore.getState().hydrate();
      useChatStore.getState().sendMessage('q');
      mockRuns[0]!.callbacks.onTextDelta('newer in memory');
      const setItem = vi.spyOn(Storage.prototype, 'setItem');
      try {
        otherTabWrites(stored());
        expect(setItem.mock.calls.filter(([k]) => k === KEY)).toHaveLength(0);
      } finally {
        setItem.mockRestore();
      }
    });

    it('writes back to drop a deleted conversation another tab saved again', () => {
      localStorage.setItem(KEY, JSON.stringify([conv('a')]));
      useChatStore.getState().hydrate();
      localStorage.setItem(DELETED_KEY, JSON.stringify(['b']));
      localStorage.setItem(KEY, JSON.stringify([conv('a'), conv('b')]));
      otherTabWrites([conv('a'), conv('b')]);
      expect(stored().map((c) => c.id)).toEqual(['a']);
    });

    it('lists conversations newest first, keeping the given order on ties', () => {
      useChatStore.getState().hydrate();
      const older = { ...conv('old'), updatedAt: '2026-01-01T00:00:00.000Z' };
      const newer = { ...conv('new'), updatedAt: '2026-02-01T00:00:00.000Z' };
      const tie = { ...conv('tie'), updatedAt: '2026-01-01T00:00:00.000Z' };
      otherTabWrites([older, tie, newer]);
      expect(useChatStore.getState().conversations.map((c) => c.id)).toEqual([
        'new',
        'old',
        'tie',
      ]);
    });

    it('filters conversations deleted elsewhere when loading', () => {
      localStorage.setItem(KEY, JSON.stringify([conv('a'), conv('b')]));
      localStorage.setItem(DELETED_KEY, JSON.stringify(['b']));
      useChatStore.getState().hydrate();
      expect(useChatStore.getState().conversations.map((c) => c.id)).toEqual([
        'a',
      ]);
    });

    it('keeps the delete when the tombstone cannot be written (storage full)', () => {
      localStorage.setItem(KEY, JSON.stringify([conv('a'), conv('b')]));
      useChatStore.getState().hydrate();
      const setItem = vi
        .spyOn(Storage.prototype, 'setItem')
        .mockImplementationOnce(() => {
          throw new DOMException('full', 'QuotaExceededError');
        });
      try {
        useChatStore.getState().deleteConversation('b');
      } finally {
        setItem.mockRestore();
      }
      expect(stored().map((c) => c.id)).toEqual(['a']);
    });

    it('saves the final answer before withdrawing its live announcement', () => {
      useChatStore.getState().hydrate();
      useChatStore.getState().sendMessage('q');
      const order: string[] = [];
      const setItem = vi
        .spyOn(Storage.prototype, 'setItem')
        .mockImplementation(function (this: Storage, k, v) {
          order.push(`set:${k}`);
          Object.defineProperty(this, k, {
            value: v,
            configurable: true,
            enumerable: true,
          });
        });
      const removeItem = vi
        .spyOn(Storage.prototype, 'removeItem')
        .mockImplementation((k) => void order.push(`remove:${k}`));
      try {
        mockRuns[0]!.callbacks.onFinish('completed');
      } finally {
        setItem.mockRestore();
        removeItem.mockRestore();
      }
      const saved = order.indexOf(`set:${KEY}`);
      const withdrawn = order.findIndex((e) => e.endsWith(LIVE_KEY));
      expect(saved).toBeGreaterThanOrEqual(0);
      expect(withdrawn).toBeGreaterThan(saved);
    });

    it('never lists its own run as a remote live answer, and withdraws it on pagehide', () => {
      useChatStore.getState().hydrate();
      useChatStore.getState().sendMessage('q');
      window.dispatchEvent(
        new StorageEvent('storage', {
          key: LIVE_KEY,
          newValue: localStorage.getItem(LIVE_KEY),
        }),
      );
      expect(useChatStore.getState().remoteLiveMessageIds).toEqual([]);
      window.dispatchEvent(new Event('pagehide'));
      expect(localStorage.getItem(LIVE_KEY)).toBeNull();
    });

    it('refreshes its live announcement from stream events, and withdraws it on error', () => {
      vi.useFakeTimers();
      try {
        useChatStore.getState().hydrate();
        useChatStore.getState().sendMessage('q');
        const id = useChatStore.getState().conversations[0]!.messages[1]!.id;
        const first = JSON.parse(localStorage.getItem(LIVE_KEY)!)[id];
        // 타이머는 돌지 않고(숨겨진 탭) 시간만 지나도 스트림 이벤트가 갱신한다
        vi.setSystemTime(Date.now() + 6_000);
        mockRuns[0]!.callbacks.onTextDelta('x');
        expect(JSON.parse(localStorage.getItem(LIVE_KEY)!)[id]).toBeGreaterThan(
          first,
        );
        mockRuns[0]!.callbacks.onError('boom');
        expect(localStorage.getItem(LIVE_KEY)).toBeNull();
      } finally {
        vi.useRealTimers();
      }
    });

    it('keeps announcing during a long run and expires a dead tab announcement on time', () => {
      vi.useFakeTimers();
      try {
        useChatStore.getState().hydrate();
        useChatStore.getState().sendMessage('q');
        const id = useChatStore.getState().conversations[0]!.messages[1]!.id;
        const first = JSON.parse(localStorage.getItem(LIVE_KEY)!)[id];
        vi.advanceTimersByTime(120_000);
        expect(JSON.parse(localStorage.getItem(LIVE_KEY)!)[id]).toBeGreaterThan(
          first,
        );

        const dead = { 'dead-asst': Date.now() };
        localStorage.setItem(LIVE_KEY, JSON.stringify(dead));
        window.dispatchEvent(
          new StorageEvent('storage', {
            key: LIVE_KEY,
            newValue: JSON.stringify(dead),
          }),
        );
        expect(useChatStore.getState().remoteLiveMessageIds).toEqual([
          'dead-asst',
        ]);
        vi.advanceTimersByTime(120_000);
        expect(useChatStore.getState().remoteLiveMessageIds).toEqual([]);
      } finally {
        vi.useRealTimers();
      }
    });

    it('shows an answer another tab is still streaming as live, and drops stale announcements', () => {
      useChatStore.getState().hydrate();
      const live = { 'b-asst': Date.now(), 'dead-asst': Date.now() - 600_000 };
      localStorage.setItem(LIVE_KEY, JSON.stringify(live));
      window.dispatchEvent(
        new StorageEvent('storage', {
          key: LIVE_KEY,
          newValue: JSON.stringify(live),
        }),
      );
      expect(useChatStore.getState().remoteLiveMessageIds).toEqual(['b-asst']);
    });
  });

  it('marks a partially streamed answer as stopped on abort', () => {
    useChatStore.getState().sendMessage('질문');
    mockRuns[0]!.callbacks.onTextDelta('부분 응답');
    useChatStore.getState().stopStreaming();

    const assistant = useChatStore.getState().conversations[0]!.messages[1]!;
    expect(assistant.content).toBe('부분 응답');
    expect(assistant.error).toBeTruthy();
  });

  it('recovers when starting the run throws synchronously', () => {
    syncThrowOnce = true;
    useChatStore.getState().sendMessage('throws');

    const state = useChatStore.getState();
    expect(state.isStreaming).toBe(false);
    expect(state.conversations[0]!.messages[1]!.error).toBeTruthy();
    useChatStore.getState().regenerateLastResponse();
    expect(useChatStore.getState().isStreaming).toBe(true);
  });

  it('drops the oldest conversations when storage is full instead of silently not saving', () => {
    const setItem = vi
      .spyOn(Storage.prototype, 'setItem')
      .mockImplementation(function (this: Storage, key, value) {
        if (JSON.parse(value).length > 1)
          throw new DOMException('full', 'QuotaExceededError');
        Object.defineProperty(this, key, {
          value,
          configurable: true,
          enumerable: true,
        });
      });
    try {
      useChatStore.getState().sendMessage('old');
      mockRuns[0]!.callbacks.onFinish('completed');
      useChatStore.getState().startNewChat();
      useChatStore.getState().sendMessage('new');
      const saved = JSON.parse(
        localStorage.getItem('agent-studio.conversations.v1')!,
      );
      expect(saved).toHaveLength(1);
      expect(saved[0].title).toBe('new');
    } finally {
      setItem.mockRestore();
    }
  });

  it('still saves new turns and renames when a stored stamp is ahead of the clock', () => {
    const future = new Date(Date.now() + 3_600_000).toISOString();
    localStorage.setItem(
      'agent-studio.conversations.v1',
      JSON.stringify([
        {
          id: 'x',
          title: 'x',
          createdAt: future,
          updatedAt: future,
          messages: [],
        },
      ]),
    );
    useChatStore.getState().hydrate();
    useChatStore.getState().sendMessage('hello');
    mockRuns[0]!.callbacks.onTextDelta('answer');
    mockRuns[0]!.callbacks.onFinish('completed');
    useChatStore.getState().renameConversation('x', 'renamed');
    const saved = JSON.parse(
      localStorage.getItem('agent-studio.conversations.v1')!,
    )[0];
    expect(saved.messages).toHaveLength(2);
    expect(saved.title).toBe('renamed');
    // 메시지 시각은 미래 값을 물려받지 않는다
    expect(Date.parse(saved.messages[0].createdAt)).toBeLessThan(
      Date.parse(future),
    );
  });

  it('keeps a new conversation ahead of stored ones stamped in the future', () => {
    const future = new Date(Date.now() + 10 * 86_400_000).toISOString();
    localStorage.setItem(
      'agent-studio.conversations.v1',
      JSON.stringify(
        Array.from({ length: 40 }, (_, i) => ({
          id: `f${i}`,
          title: 'f',
          updatedAt: future,
          messages: [],
        })),
      ),
    );
    useChatStore.getState().hydrate();
    useChatStore.getState().startNewChat();
    useChatStore.getState().sendMessage('brand new');
    const newId = useChatStore.getState().activeConversationId!;
    const saved = JSON.parse(
      localStorage.getItem('agent-studio.conversations.v1')!,
    ) as { id: string }[];
    expect(saved[0]!.id).toBe(newId);
  });

  it('does not throw on out-of-range stored stamps', () => {
    const [far] = normalizeStoredConversations([
      {
        id: 'z',
        title: 'z',
        updatedAt: '+275760-09-13T00:00:00.000Z',
        messages: [],
      },
    ]);
    expect(far!.updatedAt).toBe(new Date(0).toISOString());
    const [short] = normalizeStoredConversations([
      { id: 's', title: 's', updatedAt: '2026-01-01T00:00:00Z', messages: [] },
    ]);
    // 문자열 비교로 정렬하므로 같은 형식(ms 포함)으로 다시 쓴다
    expect(short!.updatedAt).toBe('2026-01-01T00:00:00.000Z');
  });

  it('moves a renamed conversation to the front, matching what other tabs and reloads show', () => {
    localStorage.setItem(
      'agent-studio.conversations.v1',
      JSON.stringify([
        {
          id: 'a',
          title: 'a',
          updatedAt: '2026-02-01T00:00:00.000Z',
          messages: [],
        },
        {
          id: 'b',
          title: 'b',
          updatedAt: '2026-01-01T00:00:00.000Z',
          messages: [],
        },
      ]),
    );
    useChatStore.getState().hydrate();
    useChatStore.getState().renameConversation('b', 'B');
    expect(useChatStore.getState().conversations.map((c) => c.id)).toEqual([
      'b',
      'a',
    ]);
    // 다른 탭이 이 이름을 받도록 갱신 시각도 가장 늦다
    const saved = JSON.parse(
      localStorage.getItem('agent-studio.conversations.v1')!,
    ) as { id: string }[];
    expect(saved.map((c) => c.id)).toEqual(['b', 'a']);
  });

  it('gives entries without a valid updatedAt the oldest stamp, not "now"', () => {
    const [missing, garbage] = normalizeStoredConversations([
      { id: 'm', title: 'm', messages: [] },
      { id: 'g', title: 'g', updatedAt: 'zzz', messages: [] },
    ]);
    expect(missing!.updatedAt).toBe(new Date(0).toISOString());
    expect(garbage!.updatedAt).toBe(new Date(0).toISOString());
  });

  it('drops duplicate stored conversation ids', () => {
    const c = { id: 'dup', title: 't', messages: [] };
    expect(normalizeStoredConversations([c, c])).toHaveLength(1);
  });

  it('keeps a valid conversation that follows an invalid one with the same id', () => {
    const result = normalizeStoredConversations([
      { id: 'a' },
      { id: 'a', title: 't', messages: [] },
    ]);
    expect(result.map((c) => c.title)).toEqual(['t']);
  });

  it('moves a regenerated conversation to the front so it stays within the saved range', () => {
    useChatStore.getState().sendMessage('older');
    mockRuns[0]!.callbacks.onFinish('completed');
    const olderId = useChatStore.getState().activeConversationId!;
    useChatStore.getState().startNewChat();
    useChatStore.getState().sendMessage('newer');
    mockRuns[1]!.callbacks.onFinish('completed');

    useChatStore.getState().selectConversation(olderId);
    useChatStore.getState().regenerateLastResponse();

    expect(useChatStore.getState().conversations[0]!.id).toBe(olderId);
  });
});
