import { EventType, PROTOCOL_VERSION, type BaseEvent } from '@ag-ui/core';
import { z } from 'zod';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const MAX_BODY_BYTES = 64 * 1024;
const MAX_PROMPT_CHARS = 4_000;
const MAX_REFLECTED_CHARS = 120;

const incomingMessageSchema = z.object({
  id: z.string().max(128).optional(),
  role: z.string().max(32).optional(),
  content: z.unknown().optional(),
});

const incomingRunInputSchema = z.object({
  threadId: z.string().min(1).max(128).optional(),
  runId: z.string().min(1).max(128).optional(),
  messages: z.array(incomingMessageSchema).max(200).optional(),
});

type IncomingMessage = z.infer<typeof incomingMessageSchema>;

interface DemoScenario {
  thinking: string;
  tool?: {
    name: string;
    args: Record<string, unknown>;
    result: Record<string, unknown>;
  };
  response: string;
}

function extractLastUserText(messages: IncomingMessage[] | undefined): string {
  if (!Array.isArray(messages)) return '';
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const msg = messages[i];
    if (msg?.role === 'user' && typeof msg.content === 'string') {
      return msg.content.trim().slice(0, MAX_PROMPT_CHARS);
    }
  }
  return '';
}

/** Strips newlines, backticks, and markdown control characters before echoing user input. */
function sanitizeReflectedPrompt(prompt: string): string {
  const cleaned = prompt
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/[`*_~<>[\]\\]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return 'OpenUI 기능 소개';
  return cleaned.length > MAX_REFLECTED_CHARS
    ? `${cleaned.slice(0, MAX_REFLECTED_CHARS)}…`
    : cleaned;
}

function buildScenario(prompt: string): DemoScenario {
  const lower = prompt.toLowerCase();

  if (
    lower.includes('대시보드') ||
    lower.includes('차트') ||
    lower.includes('매출') ||
    lower.includes('지표') ||
    lower.includes('analytics') ||
    lower.includes('metric') ||
    lower.includes('chart')
  ) {
    return {
      thinking:
        '사용자 요청이 성과 지표와 추이 분석이므로 주요 KPI, 월별 트래픽 차트, 채널별 표를 OpenUI Lang 카드로 조합합니다.',
      tool: {
        name: 'fetch_workspace_metrics',
        args: { period: 'last_6_months', granularity: 'monthly' },
        result: {
          revenue: '$284,500',
          activeUsers: 47320,
          conversionRate: '5.7%',
          csat: '96.4%',
        },
      },
      response: [
        'root = Card([header, kpiBlock, sections, actions])',
        'header = CardHeader("실시간 서비스 지표", "최근 6개월 · AG-UI + OpenUI 생성형 대시보드")',
        'kpiBlock = SnippetCardBlock([kpi1, kpi2, kpi3], "grid", true)',
        'kpi1 = SnippetCardItem("revenue", kpi1lhs, kpi1rhs)',
        'kpi1lhs = IconText(kpi1icon, "neutral", "m", "월 매출", "이번 달 누적", false, "horizontal")',
        'kpi1icon = Icon("circle-dollar-sign", "finance")',
        'kpi1rhs = BoldText("number", "$284,500", "+12.4%", "metric")',
        'kpi2 = SnippetCardItem("users", kpi2lhs, kpi2rhs)',
        'kpi2lhs = IconText(kpi2icon, "neutral", "m", "활성 사용자", "MAU 기준", false, "horizontal")',
        'kpi2icon = Icon("users", "people")',
        'kpi2rhs = BoldText("number", "47,320", "+6.8%", "metric")',
        'kpi3 = SnippetCardItem("conversion", kpi3lhs, kpi3rhs)',
        'kpi3lhs = IconText(kpi3icon, "neutral", "m", "전환율", "체험 → 유료", false, "horizontal")',
        'kpi3icon = Icon("trending-up", "charts")',
        'kpi3rhs = BoldText("number", "5.7%", "+0.9%", "metric")',
        'sections = SectionBlock([secTrend, secChannels], false)',
        'secTrend = SectionItem("trend", "월별 성장 추이", [trendTabs])',
        'trendTabs = Tabs([tabLine, tabBar])',
        'tabLine = TabItem("line", "사용자 추이", [lineChart])',
        'lineChart = LineChart(months, [dauSeries, mauSeries], "natural", "월", "사용자 (천 명)")',
        'months = ["7월", "8월", "9월", "10월", "11월", "12월"]',
        'dauSeries = Series("DAU", [6.2, 6.9, 7.4, 8.1, 8.9, 9.8])',
        'mauSeries = Series("MAU", [33.5, 36.2, 38.9, 41.8, 44.6, 47.3])',
        'tabBar = TabItem("bar", "매출 비교", [barChart])',
        'barChart = BarChart(months, [revSeries, targetSeries], "grouped", "월", "매출 ($k)")',
        'revSeries = Series("실적", [198, 214, 229, 248, 265, 284])',
        'targetSeries = Series("목표", [190, 205, 225, 240, 260, 275])',
        'secChannels = SectionItem("channels", "유입 채널 성과", [channelTable])',
        'channelTable = Table([colChannel, colSessions, colConv, colRevenue])',
        'colChannel = Col("채널", ["Organic Search", "Referral", "Direct", "Paid Ads"], "string")',
        'colSessions = Col("유입 수", [18420, 11250, 9640, 8010], "number")',
        'colConv = Col("전환율", ["6.4%", "9.1%", "5.8%", "4.2%"], "string")',
        'colRevenue = Col("기여 매출 ($k)", [98.4, 76.2, 61.5, 48.4], "number")',
        'actions = Buttons([btn1, btn2], "row")',
        'btn1 = Button("채널별 상세 비교 보기", @ToAssistant("유입 채널별 장단점을 비교표로 정리해줘"), "primary")',
        'btn2 = Button("알림 설정 폼 열기", @ToAssistant("주간 지표 리포트 알림 설정 폼을 만들어줘"), "secondary")',
      ].join('\n'),
    };
  }

  if (
    lower.includes('폼') ||
    lower.includes('form') ||
    lower.includes('설정') ||
    lower.includes('신청') ||
    lower.includes('문의') ||
    lower.includes('설문')
  ) {
    return {
      thinking:
        '사용자 입력을 구조화해 수집할 수 있도록 OpenUI Lang Form(입력창, 선택지, 칩, 제출 액션)을 구성합니다.',
      response: [
        'root = Card([header, intro, form])',
        'header = CardHeader("에이전트 워크플로 설정", "항목을 선택하고 제출하면 AG-UI 후속 턴으로 전달됩니다")',
        'intro = TextContent("원하는 응답 스타일과 리포트 주기를 선택해 주세요.")',
        'form = Form("agent_preferences", btns, [fcName, fcChannel, fcStyle, fcTopics])',
        'fcName = FormControl("워크스페이스 이름", Input("workspace", "예: 프로덕트 분석팀", "text", { required: true, minLength: 2 }))',
        'fcChannel = FormControl("리포트 수신 주기", Select("cadence", cadenceOpts, "주기를 선택하세요", { required: true }))',
        'cadenceOpts = [SelectItem("daily", "매일 오전 9시"), SelectItem("weekly", "매주 월요일"), SelectItem("manual", "필요할 때만")]',
        'fcStyle = FormControl("응답 방식", styleCards, "기본 출력 밀도를 선택합니다")',
        'styleCards = OptionCards("style", "single", [optConcise, optRich])',
        'optConcise = OptionCard("concise", "핵심 요약형", "짧은 결론과 액션 위주", iconZap)',
        'iconZap = Icon("zap", "general")',
        'optRich = OptionCard("rich", "생성형 UI형", "차트·표·카드를 적극 활용", iconSparkles)',
        'iconSparkles = Icon("sparkles", "general")',
        'fcTopics = FormControl("관심 영역", topicChips, "복수 선택 가능")',
        'topicChips = Chips("topics", "multiple", [chip1, chip2, chip3])',
        'chip1 = ChipItem("metrics", "지표 분석", iconBar)',
        'iconBar = Icon("bar-chart-3", "charts")',
        'chip2 = ChipItem("search", "리서치 요약", iconSearch)',
        'iconSearch = Icon("search", "general")',
        'chip3 = ChipItem("code", "코드 리뷰", iconCode)',
        'iconCode = Icon("code-2", "development")',
        'btns = Buttons([Button("설정 적용", @ToAssistant("선택한 워크플로 설정을 요약해줘"), "primary"), Button("지표 대시보드 보기", @ToAssistant("이번 달 서비스 지표 대시보드를 보여줘"), "secondary")], "row")',
      ].join('\n'),
    };
  }

  if (
    lower.includes('비교') ||
    lower.includes('compare') ||
    lower.includes('표') ||
    lower.includes('table') ||
    lower.includes('정리')
  ) {
    return {
      thinking:
        '항목 간 차이를 빠르게 스캔할 수 있도록 탭, 비교 테이블, 콜아웃으로 구성된 OpenUI 카드를 생성합니다.',
      tool: {
        name: 'compare_architecture_options',
        args: { topic: sanitizeReflectedPrompt(prompt).slice(0, 80) },
        result: { comparedItems: 3, recommendation: 'AG-UI + OpenUI Lang' },
      },
      response: [
        'root = Card([header, summary, tabs, callout, actions])',
        'header = CardHeader("에이전트 UI 스트리밍 방식 비교", "AG-UI 이벤트 프로토콜 + OpenUI Lang 기준")',
        'summary = TextContent("일반 텍스트 마크다운, JSON 스키마 UI, **OpenUI Lang** 기반 생성형 UI의 트레이드오프를 정리했습니다.")',
        'tabs = Tabs([tabTable, tabChecklist])',
        'tabTable = TabItem("matrix", "비교표", [tbl])',
        'tbl = Table([colApproach, colStreaming, colTokens, colInteractivity])',
        'colApproach = Col("방식", ["Plain Markdown", "Raw JSON UI", "OpenUI Lang"], "string")',
        'colStreaming = Col("프로그레시브 렌더", ["우수", "파싱 대기 발생", "라인 단위 즉시 렌더"], "string")',
        'colTokens = Col("토큰 효율", ["높음", "낮음 (키 반복)", "최대 67% 절감"], "string")',
        'colInteractivity = Col("상호작용(폼·차트)", ["제한적", "가능", "기본 내장 (@ToAssistant)"], "string")',
        'tabChecklist = TabItem("tips", "도입 포인트", [tipList])',
        'tipList = ListBlock([tip1, tip2, tip3], "number")',
        'tip1 = ListItem("AG-UI SSE 표준 이벤트 유지", "RUN / REASONING / TOOL_CALL / TEXT 이벤트를 그대로 사용", null, null, @ToAssistant("AG-UI 이벤트 연동 코드 예시를 보여줘"))',
        'tip2 = ListItem("OpenUI 토큰과 앱 디자인 시스템 동기화", "CSS 변수 브리지로 라이트·다크·프리셋 테마 일관성 유지", null, null, @ToAssistant("이번 달 서비스 지표 대시보드를 보여줘"))',
        'tip3 = ListItem("일반 마크다운과 생성형 UI 혼합 지원", "텍스트 설명과 openui 코드 블록을 같은 스레드에서 자연스럽게 조합", null, null, @ToAssistant("워크플로 설정 폼을 만들어줘"))',
        'callout = Callout("info", "실제 백엔드 연결 방법", "우측 상단 화면 및 AG-UI 설정 패널에서 엔드포인트 URL을 외부 서버(FastAPI, LangGraph 등)로 바꾸면 즉시 전환됩니다.")',
        'actions = Buttons([Button("대시보드 예시 보기", @ToAssistant("이번 달 서비스 지표 대시보드를 보여줘"), "primary"), Button("설정 폼 예시 보기", @ToAssistant("에이전트 설정 폼을 만들어줘"), "secondary")], "row")',
      ].join('\n'),
    };
  }

  const safePrompt = sanitizeReflectedPrompt(prompt);

  return {
    thinking:
      '일반 대화 질의에 대해 간결한 Markdown 설명을 먼저 제공하고, 이어서 OpenUI Lang 카드로 후속 탐색 액션을 제안합니다.',
    response: [
      `요청하신 **"${safePrompt}"** 에 대해 AG-UI 스트리밍으로 응답하고 있습니다.`,
      '',
      '이 챗봇 워크스페이스는 **Pooka 디자인 토큰**(웜 크림 라이트 · 7종 다크 테마 프리셋 · 외관/타이포그래피 조절) 위에 **AG-UI 프로토콜**과 **OpenUI Lang** 렌더러를 결합한 기본 에이전트 템플릿입니다.',
      '',
      '```ts',
      'import { HttpAgent } from "@ag-ui/client";',
      '',
      'const agent = new HttpAgent({ url: "/api/ag-ui", threadId });',
      'await agent.runAgent({ runId }, {',
      '  onTextMessageContentEvent: ({ event }) => appendDelta(event.delta),',
      '});',
      '```',
      '',
      '```openui',
      'root = Card([header, list, actions])',
      'header = CardHeader("OpenUI 생성형 UI 바로 체험하기", "아래 항목이나 버튼을 누르면 AG-UI 스트림으로 UI가 생성됩니다")',
      'list = ListBlock([item1, item2, item3], "number")',
      'item1 = ListItem("KPI · 차트 대시보드", "SnippetCard, Tabs, LineChart, BarChart, Table 스트리밍", null, null, @ToAssistant("이번 달 서비스 지표 대시보드를 보여줘"))',
      'item2 = ListItem("인터랙티브 설정 폼", "Input, Select, OptionCards, Chips 입력 후 에이전트로 제출", null, null, @ToAssistant("에이전트 워크플로 설정 폼을 만들어줘"))',
      'item3 = ListItem("아키텍처 비교 테이블", "Markdown · JSON UI · OpenUI Lang 비교 카드", null, null, @ToAssistant("AG-UI와 OpenUI 장단점을 비교표로 정리해줘"))',
      'actions = Buttons([Button("대시보드 생성", @ToAssistant("이번 달 서비스 지표 대시보드를 보여줘"), "primary"), Button("설정 폼 생성", @ToAssistant("에이전트 워크플로 설정 폼을 만들어줘"), "secondary")], "row")',
      '```',
    ].join('\n'),
  };
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) return Promise.resolve();
  return new Promise((resolve) => {
    const onAbort = () => {
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

function chunkText(text: string, size: number): string[] {
  const chunks: string[] = [];
  for (let i = 0; i < text.length; i += size) {
    chunks.push(text.slice(i, i + size));
  }
  return chunks;
}

async function readBoundedUtf8Body(
  request: Request,
  maxBytes: number,
): Promise<
  { ok: true; text: string } | { ok: false; status: 400 | 413; error: string }
> {
  const headerLength = request.headers.get('content-length');
  if (headerLength !== null) {
    const parsedLength = Number(headerLength);
    if (Number.isFinite(parsedLength) && parsedLength > maxBytes) {
      return {
        ok: false,
        status: 413,
        error: 'Request body exceeds size limit.',
      };
    }
  }

  if (!request.body) {
    return { ok: true, text: '' };
  }

  const reader = request.body.getReader();
  const decoder = new TextDecoder('utf-8', { fatal: false });
  let totalBytes = 0;
  let text = '';

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      totalBytes += value.byteLength;
      if (totalBytes > maxBytes) {
        await reader.cancel().catch(() => undefined);
        return {
          ok: false,
          status: 413,
          error: 'Request body exceeds size limit.',
        };
      }
      text += decoder.decode(value, { stream: true });
    }
    text += decoder.decode();
    return { ok: true, text };
  } catch {
    return { ok: false, status: 400, error: 'Failed to read request body.' };
  }
}

export async function POST(request: Request) {
  const bodyResult = await readBoundedUtf8Body(request, MAX_BODY_BYTES);
  if (!bodyResult.ok) {
    return new Response(JSON.stringify({ error: bodyResult.error }), {
      status: bodyResult.status,
      headers: { 'content-type': 'application/json' },
    });
  }
  const rawText = bodyResult.text;

  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(rawText);
  } catch {
    return new Response(
      JSON.stringify({ error: 'Invalid JSON request body.' }),
      {
        status: 400,
        headers: { 'content-type': 'application/json' },
      },
    );
  }

  const parsed = incomingRunInputSchema.safeParse(parsedJson);
  if (!parsed.success) {
    return new Response(
      JSON.stringify({ error: 'Invalid AG-UI RunAgentInput payload.' }),
      {
        status: 400,
        headers: { 'content-type': 'application/json' },
      },
    );
  }

  const payload = parsed.data;
  const threadId = payload.threadId || crypto.randomUUID();
  const runId = payload.runId || crypto.randomUUID();
  const prompt = extractLastUserText(payload.messages) || 'OpenUI 기능 소개';
  const scenario = buildScenario(prompt);
  const encoder = new TextEncoder();

  let closed = false;

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const isClosed = () => closed || request.signal.aborted;

      const safeClose = () => {
        if (closed) return;
        closed = true;
        try {
          controller.close();
        } catch {
          // Stream may already be cancelled/closed by the client.
        }
      };

      const send = (event: BaseEvent): boolean => {
        if (isClosed()) return false;
        try {
          controller.enqueue(
            encoder.encode(`data: ${JSON.stringify(event)}\n\n`),
          );
          return true;
        } catch {
          closed = true;
          return false;
        }
      };

      // 도구를 쓰는 시나리오는 계획을 공유 상태로 보낸다 — 처음엔 STATE_SNAPSHOT, 단계가 바뀌면 STATE_DELTA(JSON Patch)
      const planSteps = scenario.tool
        ? ['요청 분석', '데이터 조회', '답변 작성']
        : [];
      const startPlan = () =>
        !planSteps.length ||
        send({
          type: EventType.STATE_SNAPSHOT,
          snapshot: {
            plan: planSteps.map((content, i) => ({
              content,
              status: i === 0 ? 'in_progress' : 'pending',
            })),
          },
        } as BaseEvent);
      const advancePlan = (step: number) =>
        !planSteps.length ||
        send({
          type: EventType.STATE_DELTA,
          delta: [
            { op: 'replace', path: `/plan/${step - 1}/status`, value: 'done' },
            ...(step < planSteps.length
              ? [
                  {
                    op: 'replace',
                    path: `/plan/${step}/status`,
                    value: 'in_progress',
                  },
                ]
              : []),
          ],
        } as BaseEvent);

      try {
        if (
          !send({
            type: EventType.RUN_STARTED,
            threadId,
            runId,
            protocolVersion: PROTOCOL_VERSION,
          } as BaseEvent)
        ) {
          return;
        }

        if (!startPlan()) return;

        // 1. Reasoning stream
        const reasoningId = crypto.randomUUID();
        if (
          !send({
            type: EventType.REASONING_START,
            messageId: reasoningId,
          } as BaseEvent)
        )
          return;
        if (
          !send({
            type: EventType.REASONING_MESSAGE_START,
            messageId: reasoningId,
            role: 'reasoning',
          } as BaseEvent)
        ) {
          return;
        }
        for (const delta of chunkText(scenario.thinking, 18)) {
          if (
            !send({
              type: EventType.REASONING_MESSAGE_CONTENT,
              messageId: reasoningId,
              delta,
            } as BaseEvent)
          ) {
            return;
          }
          await sleep(18, request.signal);
        }
        if (
          !send({
            type: EventType.REASONING_MESSAGE_END,
            messageId: reasoningId,
          } as BaseEvent) ||
          !send({
            type: EventType.REASONING_END,
            messageId: reasoningId,
          } as BaseEvent)
        ) {
          return;
        }

        // 2. Optional tool call stream
        if (scenario.tool) {
          if (!advancePlan(1)) return;
          const toolCallId = crypto.randomUUID();
          if (
            !send({
              type: EventType.TOOL_CALL_START,
              toolCallId,
              toolCallName: scenario.tool.name,
            } as BaseEvent)
          ) {
            return;
          }
          const argsJson = JSON.stringify(scenario.tool.args);
          for (const delta of chunkText(argsJson, 24)) {
            if (
              !send({
                type: EventType.TOOL_CALL_ARGS,
                toolCallId,
                delta,
              } as BaseEvent)
            ) {
              return;
            }
            await sleep(14, request.signal);
          }
          if (!send({ type: EventType.TOOL_CALL_END, toolCallId } as BaseEvent))
            return;
          await sleep(120, request.signal);
          if (
            !send({
              type: EventType.TOOL_CALL_RESULT,
              messageId: crypto.randomUUID(),
              toolCallId,
              content: JSON.stringify(scenario.tool.result, null, 2),
              role: 'tool',
            } as BaseEvent)
          ) {
            return;
          }
        }

        if (scenario.tool && !advancePlan(2)) return;

        // 3. Text / OpenUI Lang progressive stream
        const messageId = crypto.randomUUID();
        if (
          !send({
            type: EventType.TEXT_MESSAGE_START,
            messageId,
            role: 'assistant',
          } as BaseEvent)
        ) {
          return;
        }

        const lines = scenario.response.split('\n');
        for (let i = 0; i < lines.length; i += 1) {
          const line = lines[i] ?? '';
          const suffix = i < lines.length - 1 ? '\n' : '';
          if (
            !send({
              type: EventType.TEXT_MESSAGE_CONTENT,
              messageId,
              delta: line + suffix,
            } as BaseEvent)
          ) {
            return;
          }
          await sleep(26, request.signal);
        }

        if (!send({ type: EventType.TEXT_MESSAGE_END, messageId } as BaseEvent))
          return;
        if (scenario.tool && !advancePlan(3)) return;
        send({ type: EventType.RUN_FINISHED, threadId, runId } as BaseEvent);
      } catch (error) {
        console.error('AG-UI demo stream failed', error);
        send({
          type: EventType.RUN_ERROR,
          message: '에이전트 응답 스트리밍 중 오류가 발생했습니다.',
        } as BaseEvent);
      } finally {
        safeClose();
      }
    },
    cancel() {
      closed = true;
    },
  });

  return new Response(stream, {
    headers: {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-cache, no-transform',
      connection: 'keep-alive',
    },
  });
}
