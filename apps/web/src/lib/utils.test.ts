import { afterEach, describe, expect, it, vi } from 'vitest';
import { ensureRandomUUID, formatRelativeTime, randomId } from './utils';

afterEach(() => vi.unstubAllGlobals());

describe('randomId', () => {
  it('works where crypto.randomUUID is missing (plain http on a LAN address)', () => {
    const real = globalThis.crypto;
    vi.stubGlobal('crypto', {
      getRandomValues: (a: Uint8Array) => real.getRandomValues(a),
    });
    const ids = new Set(Array.from({ length: 50 }, () => randomId()));
    expect(ids.size).toBe(50);
    for (const id of ids)
      expect(id).toMatch(
        /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
      );
  });

  it('polyfills crypto.randomUUID for libraries that call it directly (OpenUI citations)', () => {
    const real = globalThis.crypto;
    const fake = {
      getRandomValues: (a: Uint8Array) => real.getRandomValues(a),
    } as Crypto;
    vi.stubGlobal('crypto', fake);
    ensureRandomUUID();
    expect(typeof fake.randomUUID).toBe('function');
    expect(fake.randomUUID()).toMatch(/^[0-9a-f-]{36}$/);
  });
});

describe('formatRelativeTime', () => {
  it('never shows a future time (clock moved back after a save)', () => {
    const future = new Date(Date.now() + 3 * 3_600_000).toISOString();
    expect(formatRelativeTime(future)).toBe(
      formatRelativeTime(new Date().toISOString()),
    );
  });
});
