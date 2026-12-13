import '@testing-library/jest-dom/vitest';
import { afterEach, vi } from 'vitest';

// 테스트 사이에 상태가 새지 않게 — 저장소와 가짜 타이머를 매 테스트 뒤 되돌린다.
// spy · stubGlobal · stubEnv 는 vitest.config.ts 의 restoreMocks · unstubGlobals · unstubEnvs 가 매 테스트 앞에 되돌린다.
afterEach(() => {
  vi.useRealTimers();
  // node 환경 테스트(`@vitest-environment node`)에는 window 가 없다
  if (typeof window === 'undefined') return;
  window.localStorage.clear();
  window.sessionStorage.clear();
});
