import { defineConfig } from '@playwright/test';
import base from './playwright.config';

// 실서버 점검 — 흉내 없이 내장 데모 엔드포인트(src/app/api/ag-ui/route.ts)의 실제 스트림으로 돈다.
export default defineConfig({
  ...base,
  testDir: './e2e/live',
  testIgnore: undefined,
  timeout: 90_000,
});
