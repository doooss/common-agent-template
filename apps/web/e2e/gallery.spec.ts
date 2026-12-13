import { STATES } from '../src/gallery/states';
import { OPENUI_MESSAGE_STATES } from '../src/gallery/states/message';
import { expect, test } from './fixtures';

// 갤러리는 서버 없이 상태 데이터만 그린다 — 모든 상태가 보이고 콘솔 오류가 없어야 한다(fixture 가 검사)
test('renders every gallery state', async ({ page }) => {
  await page.goto('/gallery');
  for (const [card, states] of Object.entries(STATES))
    for (const state of states)
      await expect(
        page.getByTestId(`gallery-${card}-${state.id}`),
      ).toBeVisible();
  // 접힌 도구 카드를 모두 펼쳐 인자 · 결과도 그린다
  const toolCards = page
    .locator('[data-testid^="gallery-tool-call-"]')
    .locator('button[aria-expanded="false"]');
  // 펼친 카드는 목록에서 빠진다 — 접힌 카드가 남지 않을 때까지 첫 카드를 연다
  while ((await toolCards.count()) > 0) await toolCards.first().click();
  await expect(page.getByText('{"hits":3}').first()).toBeVisible();
  // OpenUI 상태는 Markdown 으로 떨어지지 않고 OpenUI 화면으로 그려져야 한다
  for (const id of OPENUI_MESSAGE_STATES)
    await expect(
      page
        .getByTestId(`gallery-message-${id}`)
        .locator('[data-openui-surface]'),
    ).toBeVisible();
  await expect(
    page
      .getByTestId('gallery-message-openui')
      .locator('[data-openui-surface]')
      .getByText('짧은 본문이 카드 안에 그려진다.', { exact: true }),
  ).toBeVisible();
});

test('a state link scrolls to that state', async ({ page }) => {
  await page.goto('/gallery#message/interrupted');
  await expect(
    page.getByTestId('gallery-message-interrupted'),
  ).toBeInViewport();
});
