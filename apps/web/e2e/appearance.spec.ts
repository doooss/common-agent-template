import { composer, expect, test } from './fixtures';

test('applies the chosen tone and keeps it across a reload', async ({
  page,
}) => {
  await page.goto('/');
  await expect(composer(page)).toBeVisible();
  const root = page.locator('html');
  const sidebar = page.locator('#workspace-conversations');
  await expect(root).toHaveAttribute('data-tone', 'natural');

  await page.getByRole('button', { name: '화면 및 AG-UI 설정' }).click();
  // 라디오는 화면에서 숨기고 라벨을 누르게 한다
  await page.getByText('Warm', { exact: true }).click();
  await expect(page.getByRole('radio', { name: 'Warm' })).toBeChecked();
  await expect(root).toHaveAttribute('data-tone', 'warm');
  // 사이드바는 캔버스와 별도인 톤의 사이드바 색을 쓴다
  await expect(sidebar).toHaveCSS('background-color', 'oklch(0.948 0.018 72)');

  await page.reload();
  await expect(composer(page)).toBeVisible();
  await expect(root).toHaveAttribute('data-tone', 'warm');
  await expect(sidebar).toHaveCSS('background-color', 'oklch(0.948 0.018 72)');
});
