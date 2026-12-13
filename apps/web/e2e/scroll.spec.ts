import { composer, expect, send, test } from './fixtures';

test('offers a jump back to the latest message after scrolling up', async ({
  page,
}) => {
  await page.goto('/');
  await expect(composer(page)).toBeVisible();
  await send(page, '긴 답변 보여줘');
  const last = page.getByText('마지막 줄');
  await expect(last).toBeInViewport();
  const jump = page.getByRole('button', { name: '최신으로' });
  await expect(jump).toHaveCount(0);

  await page
    .locator('main')
    .first()
    .evaluate((el) => {
      el.scrollTop = 0;
    });
  await expect(jump).toBeVisible();
  await expect(last).not.toBeInViewport();

  await jump.click();
  await expect(last).toBeInViewport();
  await expect(jump).toHaveCount(0);
});

test.describe('jump to latest', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/');
    await expect(composer(page)).toBeVisible();
    await send(page, '긴 답변 보여줘');
    await expect(page.getByText('마지막 줄')).toBeInViewport();
    await page
      .locator('main')
      .first()
      .evaluate((el) => {
        el.scrollTop = 0;
      });
    await expect(page.getByRole('button', { name: '최신으로' })).toBeVisible();
  });

  test('moves keyboard focus to the composer', async ({ page }) => {
    await page.getByRole('button', { name: '최신으로' }).focus();
    await page.keyboard.press('Enter');
    await expect(composer(page)).toBeFocused();
  });

  test('hides at once when a message is sent while scrolled up', async ({
    page,
  }) => {
    await composer(page).fill('인사해줘');
    // 전송 뒤 버튼이 한 번이라도 다시 그려지면 기록한다
    await page.evaluate(() => {
      const seen: string[] = [];
      (window as unknown as { seen: string[] }).seen = seen;
      new MutationObserver(() => {
        for (const b of document.querySelectorAll('button'))
          if (b.textContent?.includes('최신')) seen.push(b.textContent);
      }).observe(document.body, {
        subtree: true,
        childList: true,
        characterData: true,
      });
    });
    await composer(page).press('Enter');
    await expect(page.getByText('안녕하세요.')).toBeVisible();
    await expect(page.getByRole('button', { name: /최신/ })).toHaveCount(0);
    expect(
      await page.evaluate(() => (window as unknown as { seen: string[] }).seen),
    ).toEqual([]);
  });

  test('hides when a resize brings the bottom into reach', async ({ page }) => {
    const main = page.locator('main').first();
    await main.evaluate((el) => {
      el.scrollTop = el.scrollHeight - el.clientHeight - 100;
    });
    await expect(page.getByRole('button', { name: '최신으로' })).toBeVisible();
    const size = page.viewportSize()!;
    await page.setViewportSize({ width: size.width, height: size.height + 80 });
    await expect(page.getByRole('button', { name: '최신으로' })).toHaveCount(0);
  });
});
