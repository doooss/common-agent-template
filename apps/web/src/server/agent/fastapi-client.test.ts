// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { ApiRequestError, retryWhileRunSettles } from './fastapi-client';

const busy = () =>
  new ApiRequestError(409, 'RUN_IN_PROGRESS', '이미 실행 중입니다.');

describe('retryWhileRunSettles', () => {
  it('gives up with the last conflict once the waits run out', async () => {
    const send = vi.fn(() => Promise.reject(busy()));
    await expect(
      retryWhileRunSettles(send, undefined, [1, 1]),
    ).rejects.toMatchObject({ code: 'RUN_IN_PROGRESS' });
    expect(send).toHaveBeenCalledTimes(3);
  });

  it('does not retry other errors or an aborted request', async () => {
    const other = new ApiRequestError(409, 'APPROVAL_MISMATCH', '맞지 않음');
    const failing = vi.fn(() => Promise.reject(other));
    await expect(retryWhileRunSettles(failing, undefined, [1])).rejects.toBe(
      other,
    );
    expect(failing).toHaveBeenCalledTimes(1);

    const controller = new AbortController();
    const conflicted = vi.fn(() => {
      controller.abort();
      return Promise.reject(busy());
    });
    await expect(
      retryWhileRunSettles(conflicted, controller.signal, [60_000]),
    ).rejects.toMatchObject({ code: 'RUN_IN_PROGRESS' });
    expect(conflicted).toHaveBeenCalledTimes(1);
  });
});
