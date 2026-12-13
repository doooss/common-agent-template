import { describe, expect, it, vi } from 'vitest';
import {
  clearDraft,
  draftStorageKey,
  loadDraft,
  moveDraft,
  NEW_CONVERSATION_DRAFT,
  pruneDrafts,
  saveDraft,
} from './composer-draft';

describe('composer-draft', () => {
  it('saves, loads and clears a draft per conversation', () => {
    saveDraft('a', '쓰던 글');
    saveDraft('b', 'other');
    expect(loadDraft('a')).toBe('쓰던 글');
    expect(loadDraft('b')).toBe('other');
    clearDraft('a');
    expect(loadDraft('a')).toBe('');
    expect(window.localStorage.getItem(draftStorageKey('a'))).toBeNull();
  });

  it('removes the key instead of storing a blank draft', () => {
    saveDraft('a', 'x');
    saveDraft('a', '  \n ');
    expect(window.localStorage.getItem(draftStorageKey('a'))).toBeNull();
  });

  it('keeps a long draft whole', () => {
    const long = 'x'.repeat(50_000);
    saveDraft('a', long);
    expect(loadDraft('a')).toBe(long);
  });

  it('drops the older draft when a save fails, so it cannot come back', () => {
    saveDraft('a', 'older');
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('quota', 'QuotaExceededError');
    });
    saveDraft('a', 'newer');
    expect(loadDraft('a')).toBe('');
  });

  it('moves the new-chat draft to a created conversation', () => {
    saveDraft(NEW_CONVERSATION_DRAFT, '쓰던 글');
    moveDraft(NEW_CONVERSATION_DRAFT, 'c1');
    expect(loadDraft('c1')).toBe('쓰던 글');
    expect(loadDraft(NEW_CONVERSATION_DRAFT)).toBe('');
  });

  it('prunes only the drafts of deleted conversations', () => {
    saveDraft('kept', 'k');
    saveDraft('deleted', 'd');
    saveDraft(NEW_CONVERSATION_DRAFT, 'n');
    pruneDrafts(['deleted']);
    expect(loadDraft('kept')).toBe('k');
    expect(loadDraft('deleted')).toBe('');
    expect(loadDraft(NEW_CONVERSATION_DRAFT)).toBe('n');
  });

  it('gives up quietly when storage throws', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('quota', 'QuotaExceededError');
    });
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new DOMException('denied', 'SecurityError');
    });
    expect(() => saveDraft('a', 'x')).not.toThrow();
    expect(loadDraft('a')).toBe('');
  });
});
