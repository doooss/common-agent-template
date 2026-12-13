// 테스트 공용 — SSE 응답 본문을 AG-UI 이벤트 배열로 읽는다.
export async function readSse(
  response: Response,
): Promise<Array<Record<string, unknown>>> {
  const text = await response.text();
  return text
    .split('\n\n')
    .map((block) => block.trim())
    .filter((block) => block.startsWith('data:'))
    .map(
      (block) => JSON.parse(block.slice(5).trim()) as Record<string, unknown>,
    );
}
