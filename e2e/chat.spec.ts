import { statePayload } from '../src/gallery/states';
import { composer, expect, messageAlert, send, test } from './fixtures';

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await expect(composer(page)).toBeVisible();
});

test('streams a tool call and the answer', async ({ page }) => {
  await send(page, '도구로 찾아줘');
  const card = page.getByRole('button', { name: /Search Docs/ });
  await expect(card).toContainText('완료');
  await card.click();
  await expect(
    page.getByText(statePayload('tool-call', 'completed').result!),
  ).toBeVisible();
  await expect(page.getByText('문서 3건을 찾았습니다.')).toBeVisible();
  await expect(page.getByRole('button', { name: '메시지 전송' })).toBeVisible();
});

test('streams a plain answer without an alert', async ({ page }) => {
  await send(page, '인사해줘');
  await expect(page.getByText('안녕하세요.')).toBeVisible();
  await expect(page.getByRole('button', { name: '메시지 전송' })).toBeVisible();
  await expect(messageAlert(page)).toHaveCount(0);
});

test('keeps the partial answer and shows a run error', async ({ page }) => {
  await send(page, '오류 내줘');
  await expect(page.getByText('일부 답변')).toBeVisible();
  await expect(messageAlert(page)).toContainText('에이전트 내부 오류');
});

test('reports a stream that ends without RUN_FINISHED', async ({ page }) => {
  await send(page, '끊김 재현');
  await expect(page.getByText('중간까지만')).toBeVisible();
  await expect(messageAlert(page)).toContainText(
    '응답이 완료되지 않은 채 연결이 끝났습니다',
  );
});

test('stops a running turn', async ({ page }) => {
  await send(page, '대기해줘');
  const stop = page.getByRole('button', { name: '생성 중지' });
  await expect(stop).toBeVisible();
  await stop.click();
  await expect(page.getByRole('button', { name: '메시지 전송' })).toBeVisible();
  await expect(messageAlert(page)).toHaveText('응답 생성을 중단했습니다.');
});

test('keeps an unsent draft across a reload', async ({ page }) => {
  await composer(page).fill('보내지 않은 글');
  await page.reload();
  await expect(composer(page)).toHaveValue('보내지 않은 글');
});

test('survives tool names that match inherited object methods', async ({
  page,
}) => {
  await send(page, '내장 이름 보여줘');
  await expect(page.getByRole('button', { name: /Constructor/ })).toBeVisible();
  await expect(
    page.getByRole('button', { name: /Has Own Property|HasOwnProperty/ }),
  ).toBeVisible();
  await expect(page.getByText('끝', { exact: true })).toBeVisible();
  await expect(composer(page)).toBeVisible();
});

test('shows narration before a tool call as a quiet line', async ({ page }) => {
  await send(page, '서술 보여줘');
  await expect(page.getByText('정리했습니다.')).toBeVisible();
  await expect(page.locator('[data-narration]')).toHaveText(
    '문서를 확인해 볼게요.',
  );
});

test('docks the agent plan from shared state above the composer', async ({
  page,
}) => {
  await send(page, '계획 세워줘');
  const dock = page.getByTestId('plan-dock');
  await expect(dock).toContainText('데이터 조회');
  await expect(dock).toContainText('1/2');
  await dock.getByRole('button', { name: /데이터 조회/ }).click();
  await expect(dock.getByRole('list')).toContainText('완료: 요청 분석');
  await dock.getByRole('button', { name: '계획 닫기' }).click();
  await expect(dock).toHaveCount(0);
  await expect(composer(page)).toBeFocused();

  // 다음 계획 응답이 오면 다시 보이고, 계획 없는 응답이 오면 내린다
  await send(page, '계획 다시');
  await expect(dock).toContainText('1/2');
  await send(page, '안녕');
  await expect(dock).toHaveCount(0);
});
