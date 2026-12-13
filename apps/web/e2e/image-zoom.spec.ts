import { composer, expect, SAMPLE_IMAGE, send, test } from './fixtures';

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await expect(composer(page)).toBeVisible();
  await send(page, '이미지 보여줘');
});

test('opens a markdown image full screen and toggles its actual size', async ({
  page,
}) => {
  await page.getByRole('button', { name: '주황 견본 크게 보기' }).click();
  const viewer = page.getByRole('dialog', { name: '주황 견본' });
  const image = viewer.getByRole('img', { name: '주황 견본' });
  await expect(image).toBeVisible();
  // 화면에 맞춤: 화면보다 큰 원본을 뷰어 안으로 줄인다
  const viewport = page.viewportSize()!;
  await expect
    .poll(async () => (await image.boundingBox())!.width)
    .toBeGreaterThan(viewport.width / 3);
  const fitted = (await image.boundingBox())!;
  expect(fitted.width).toBeLessThan(SAMPLE_IMAGE.width);
  expect(fitted.width).toBeLessThanOrEqual(viewport.width);
  expect(fitted.height).toBeLessThanOrEqual(viewport.height);

  await viewer.getByRole('button', { name: '원본 크기' }).click();
  await expect(
    viewer.getByRole('button', { name: '화면에 맞춤' }),
  ).toHaveAttribute('aria-pressed', 'true');
  await expect
    .poll(async () => (await image.boundingBox())!.width)
    .toBe(SAMPLE_IMAGE.width);

  await page.keyboard.press('Escape');
  await expect(viewer).toBeHidden();
  await expect(
    page.getByRole('button', { name: '주황 견본 크게 보기' }),
  ).toBeFocused();
});

test('opens a generated ImageBlock and closes from the empty area', async ({
  page,
}) => {
  await page.getByRole('button', { name: '견본 사진 크게 보기' }).click();
  const viewer = page.getByRole('dialog', { name: '견본 사진' });
  await expect(viewer.getByRole('img', { name: '견본 사진' })).toBeVisible();

  await page.mouse.click(10, 300);
  await expect(viewer).toBeHidden();
});
