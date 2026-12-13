import { describe, expect, it } from 'vitest';
import {
  MAX_PLAN_STEPS,
  normalizePlan,
  planFromState,
  planProgress,
} from './agent-plan';

describe('planFromState', () => {
  it('reads the plan array and maps common status names', () => {
    expect(
      planFromState({
        plan: [
          { content: '분석', status: 'completed' },
          { title: '조회', status: 'RUNNING' },
          { text: '작성' },
        ],
      }),
    ).toEqual([
      { content: '분석', status: 'done' },
      { content: '조회', status: 'in_progress' },
      { content: '작성', status: 'pending' },
    ]);
  });

  it('returns undefined without a plan array, and [] for a cleared plan', () => {
    for (const state of [undefined, null, [], 'x', {}, { plan: 'x' }])
      expect(planFromState(state)).toBeUndefined();
    expect(planFromState({ plan: [] })).toEqual([]);
  });

  it('drops malformed steps and cleans agent text', () => {
    expect(
      normalizePlan([
        null,
        [],
        { content: '   ' },
        { content: 7 },
        { content: 'a‮b\nc', status: 'weird' },
        { content: 'x'.repeat(500), status: 'done' },
      ]),
    ).toEqual([
      { content: 'a b c', status: 'pending' },
      { content: 'x'.repeat(200), status: 'done' },
    ]);
    expect(
      normalizePlan(Array.from({ length: 100 }, () => ({ content: 's' }))),
    ).toHaveLength(MAX_PLAN_STEPS);
  });
});

describe('agent-controlled status names', () => {
  it('does not resolve inherited object keys as statuses', () => {
    for (const status of [
      'constructor',
      '__proto__',
      'toString',
      'hasOwnProperty',
    ])
      expect(normalizePlan([{ content: 'a', status }])).toEqual([
        { content: 'a', status: 'pending' },
      ]);
  });

  it('accepts hyphen and space spellings and keeps emoji joiners', () => {
    expect(
      normalizePlan([
        { content: 'a', status: 'in-progress' },
        { content: '👨‍👩‍👧 가족', status: 'In Progress' },
      ]),
    ).toEqual([
      { content: 'a', status: 'in_progress' },
      { content: '👨‍👩‍👧 가족', status: 'in_progress' },
    ]);
  });
});

describe('planProgress', () => {
  it('reports the current step and completion', () => {
    const plan = normalizePlan([
      { content: 'a', status: 'done' },
      { content: 'b', status: 'pending' },
      { content: 'c', status: 'in_progress' },
    ])!;
    expect(planProgress(plan)).toEqual({
      done: 1,
      total: 3,
      allDone: false,
      current: { content: 'c', status: 'in_progress' },
    });
    expect(
      planProgress([{ content: 'a', status: 'pending' }]).current?.content,
    ).toBe('a');
    expect(planProgress([{ content: 'a', status: 'done' }]).allDone).toBe(true);
    expect(planProgress([]).allDone).toBe(false);
  });
});
