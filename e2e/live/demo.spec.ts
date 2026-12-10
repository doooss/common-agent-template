import { expect, test } from '@playwright/test';

// 흉내 없이 내장 데모 엔드포인트의 실제 스트림 — OpenUI 대시보드가 끝까지 그려지는지 본다
test('renders the demo dashboard from the built-in endpoint', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/');
  const composer = page.getByRole('combobox', { name: '메시지 입력' });
  await composer.fill('이번 달 서비스 지표 대시보드를 보여줘');
  await composer.press('Enter');
  // 실제 스트림 — dev 서버가 첫 요청에 경로를 컴파일하고 데모가 천천히 흘려보낸다
  await expect(page.getByText('워크스페이스 지표 조회')).toBeVisible({
    timeout: 30_000,
  });
  await expect(page.getByRole('button', { name: '메시지 전송' })).toBeVisible({
    timeout: 30_000,
  });
  // 데모는 계획을 STATE_SNAPSHOT · STATE_DELTA 로 보낸다 — 끝나면 모두 완료
  await expect(page.getByTestId('plan-dock')).toContainText('3/3');
  expect(errors).toEqual([]);
});
