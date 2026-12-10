import path from 'node:path';
import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  css: {
    postcss: {
      plugins: [],
    },
  },
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: ['./src/test/setup.ts'],
    include: ['src/**/*.test.{ts,tsx}'],
    // 테스트 사이에 상태가 새지 않게 — spy · mock 구현 · stubGlobal · stubEnv 를 매 테스트 *앞*에 되돌린다.
    // 그래서 beforeAll · 모듈 · describe 범위에서 건 mock 구현은 첫 테스트 전에 지워진다: beforeEach 나 테스트 안에서 건다.
    // 저장소 · 타이머 정리는 src/test/setup.ts
    restoreMocks: true,
    unstubGlobals: true,
    unstubEnvs: true,
  },
});
