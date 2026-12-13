import { defineConfig } from '@playwright/test';
import base from './playwright.config';

// 서버 저장 화면 — AGENT_BACKEND=fastapi 로 뜬 웹 서버에서 대화 목록 · 다시 열기 · 승인 답을 본다.
// /api/sessions · /api/ag-ui 응답은 e2e/server/ 의 테스트가 브라우저에서 흉내 내므로 apps/api 는 띄우지 않는다.
// 웹 서버가 apps/api 를 부르면 닿지 않는 주소(AGENT_API_URL)로 가서 테스트가 실패한다.
const PORT = 3101;

export default defineConfig({
  ...base,
  testDir: './e2e/server',
  testIgnore: undefined,
  use: { ...base.use, baseURL: `http://127.0.0.1:${PORT}` },
  webServer: {
    command: `pnpm exec next dev --hostname 127.0.0.1 -p ${PORT}`,
    url: `http://127.0.0.1:${PORT}`,
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
    env: {
      NEXT_PUBLIC_AGUI_URL: '/api/ag-ui',
      AGENT_BACKEND: 'fastapi',
      AGENT_API_URL: 'http://127.0.0.1:9',
    },
  },
});
