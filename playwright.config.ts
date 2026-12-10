import { defineConfig, devices } from '@playwright/test';

// 결정론적 e2e — AG-UI 엔드포인트를 e2e/fixtures.ts 가 네트워크 계층에서 흉내 내므로 모델 · 외부 서버 없이 돈다.
// 내장 데모 엔드포인트를 그대로 쓰는 실서버 점검은 playwright.live.config.ts (`pnpm e2e:live`).
export const PORT = 3100; // `pnpm dev`(3000)와 겹치지 않게

export default defineConfig({
  testDir: './e2e',
  testIgnore: 'live/**',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  // CI 는 한 번 재시도해 trace 를 남기되, 재시도로만 통과한 테스트도 실패로 본다
  retries: process.env.CI ? 1 : 0,
  failOnFlakyTests: !!process.env.CI,
  reporter: process.env.CI ? 'line' : 'list',
  use: {
    baseURL: `http://127.0.0.1:${PORT}`,
    trace: 'on-first-retry',
    // 서버(로컬 · CI)와 다른 시간대 — 시각을 서버에서 그려 hydration 이 어긋나면 콘솔 오류로 잡힌다
    timezoneId: 'Pacific/Honolulu',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: {
    // next start 대신 dev — React 개발 모드 경고가 콘솔 오류 검사에 잡히게
    command: `pnpm exec next dev --hostname 127.0.0.1 -p ${PORT}`,
    url: `http://127.0.0.1:${PORT}`,
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
    // .env.local 의 외부 AG-UI URL 대신 흉내 낼 내장 경로를 쓴다
    env: { NEXT_PUBLIC_AGUI_URL: '/api/ag-ui' },
  },
});
