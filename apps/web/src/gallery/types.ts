// 카드 갤러리 — 채팅 카드의 상태를 이름 + 그 상태의 데이터로 둔다.
// states/ 는 데이터만 둔다(React 없음). 갤러리 페이지, 단위 테스트(states.test.tsx), Playwright e2e 가 같은 데이터를 읽는다.

export interface CardState<P> {
  /** 갤러리 주소의 조각(/gallery#<card>/<id>) — 링크가 깨지지 않게 이름을 바꾸지 않는다 */
  id: string;
  title: string;
  /** 이 상태에서 볼 점 한 줄 */
  note?: string;
  payload: P;
}
