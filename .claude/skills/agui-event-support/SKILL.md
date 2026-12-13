---
name: agui-event-support
description: >
  Add or change how the chat app handles an AG-UI event or message part, end to end:
  stream callback, store reducer, persistence and cross-tab sync, rendering, demo
  endpoint and tests. Use when a new AG-UI event type, tool-call behaviour or
  message part has to show up in the chat UI.
---

# AG-UI event support

An AG-UI event reaches the screen through five layers. Change them in this order and keep each layer's contract. A part that is rendered but not normalised is lost on reload. A part that is streamed but not guarded can overwrite a finished answer.

Paths below are relative to `apps/web/`. The browser only talks to this app's server: `/api/ag-ui` picks a backend (`AGENT_BACKEND`, `src/server/agent/config.ts`), and each backend writes AG-UI events through `AguiWriter` (`src/server/agent/events.ts`).

## 1. Model the part

`src/types/chat.ts`: add a variant to `MessagePart` (or a field to `ChatToolCall`). Keep it plain JSON: browser-stored conversations persist it to localStorage and sync it across tabs, and server-stored ones receive it as JSON from `/api/sessions/<id>`.

## 2. Stream callback

`src/lib/agui-client.ts`:

- Add a callback to `AguiStreamCallbacks`.
- Handle the event in `startAguiTurn`'s `runAgent` subscriber, inside `if (live())`. Events that arrive after the run settled (finished, stopped or errored) must be dropped.
- Failures go through `errorOnce`:
  - `'run'` is for an agent `RUN_ERROR`.
  - `'transport'` is for a fetch or connection failure, a stream that closes without `RUN_FINISHED`, or a `RUN_ERROR` with code `abort` (the request was cut as the page unloads).
  - The user's Stop is not an error. It ends as `onFinish('aborted')`.
- `toAguiMessages` sends only each message's `content` back as history, within `MAX_HISTORY_BYTES` and `MAX_HISTORY_MESSAGES`. Extend it, and its tests in `src/lib/agui-client.test.ts`, only if the agent must see the new part.

## 3. Store

`src/stores/chat-store.ts`:

- Implement the callback in the `callbacks` object in `runStreamForConversation`, next to `onToolCallResult`.
  - Change the message only through `updateAssistantMessage`. It bumps `updatedAt`, which `mergeByRecency` uses to merge storage and other tabs, and it leaves alone a reply that another tab has replaced.
  - Reuse `appendTextPart`, `appendThinkingPart` and `upsertToolPart` where they fit.
- Add the callback name to the `touchLive` wrapper list below the `callbacks` object, so other tabs see that the stream is alive.
- Extend `normalizeStoredPart`. Stored data from older versions and from other tabs is untrusted, so validate every field and return `null` for anything malformed rather than throwing. Server transcripts go through the same function (`normalizeServerMessages`).
- A part that can be left mid-stream, like a running tool call, gets its final state in `finalizeParts`. Every end path goes through `finalizeParts`: finish, stop, error, every save including pagehide, and load from storage or another tab. Logic placed only in `onFinish` or `onError` misses a tab closed mid-stream.

## 4. Render

- `src/components/chat/message-item.tsx`: render the new `part.type` in the parts loop, in stream order.
  - Consecutive tool parts are grouped into one `ToolGroup`. Tool-like UI belongs in `tool-call-card.tsx`.
  - A tool card's header is a one-line phrase from `humanizeTool` (`src/lib/humanize-tool.ts`). Add the agent's tools to `TOOL_LINES` there; an unlisted tool shows its formatted name and short args.
  - Text parts go through `parseMessageSegments` to `OpenUIBlock` or `MarkdownContent`. Never render untrusted model text with `dangerouslySetInnerHTML`.
- Shared state (`STATE_SNAPSHOT`, `STATE_DELTA`) reaches the store through `onStateChanged` in `agui-client.ts`, which already applies the JSON Patch deltas. Read the key you need from the whole state, as `planFromState` does for `plan` (`src/lib/agent-plan.ts`), and validate it there: the state comes from the agent.
- `src/components/chat/chat-workspace.tsx`: add the part to `lastPartSignature`. It drives auto-scroll during streaming and reads `part.content` for every part that is not a tool.

## 5. Server backends

- Demo (`src/server/agent/demo.ts`): `buildScenario` only returns `DemoScenario` data, picked by keywords in the last user message. Add the data and a scenario, emit the event in `demoBackend` through the `AguiWriter` (`out.event(...)` for raw events, or its helpers), and pass `run.signal` to `sleep` so a client abort ends the stream.
- FastAPI (`src/server/agent/fastapi.ts`): if the event comes from `apps/api`, map it in `FastapiRunMapper`, and rebuild it from the stored events in `transcript.ts` so a reopened conversation shows it too. The API event contract and its rules are in [the Agent rules](../../rules/agent.md#웹-화면-연결).
- Events the client must recognise by name (custom events, interrupt reasons) are declared once in `src/lib/agui-protocol.ts`, which both the server and the client import.

## Verify

- `src/lib/agui-turn.test.ts`: mocked `HttpAgent` event sequences, including events after `RUN_FINISHED`. Add the new handler to its mock `Subscriber` type and to the `callbacks()` factory.
- `src/stores/chat-store.test.ts`: the reducer, `normalizeStoredConversations` with malformed input, reload, and the `cross-tab sync` block.
- `src/components/chat/message-item.test.tsx`, `src/app/api/ag-ui/route.test.ts` (demo), and for the FastAPI mapping `src/server/agent/fastapi.test.ts` and `src/app/api/sessions/sessions.test.ts`.
- Add a state with the new part to `src/gallery/states/message.ts` (or `tool-call.ts`). The gallery (`/gallery`) shows it, and `src/gallery/states.test.tsx` and the e2e gallery spec render it and fail on any console error.
- Run `pnpm test`, `pnpm check-types` and `pnpm lint` in `apps/web`.
- Run `AGENT_BACKEND=demo pnpm dev` in `apps/web` and send a prompt that triggers the demo scenario. Reload during streaming and after it ends, and check a second tab. For a FastAPI event, run `uv run poe dev` from the repository root and reopen the conversation after the answer ends.
  - While the first tab streams, a second tab shows only the generating indicator (`remoteLiveMessageIds`). The content arrives once the first tab saves on finish, error or pagehide.
- Record what you ran in the PR Ship gate.
