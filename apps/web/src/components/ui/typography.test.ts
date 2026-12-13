import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const rootDir = path.resolve(__dirname, '../../..');

describe('single-base typography contract (Pooka)', () => {
  it('anchors the four semantic type roles and OpenUI bridge on --agent-base-size without area overrides', () => {
    const css = readFileSync(
      path.join(rootDir, 'src/app/globals.css'),
      'utf8',
    ).replace(/\s+/g, ' ');
    expect(css).toContain('--agent-base-size: 0.75rem;');
    expect(css).toContain('--agent-chat-line-height: 1.45;');
    expect(css).toContain('--text-body: var(--agent-base-size);');
    expect(css).toContain(
      '--text-meta: max(0.6875rem, calc(var(--agent-base-size) - 0.0625rem));',
    );
    expect(css).toContain(
      '--text-heading: calc(var(--agent-base-size) + 0.125rem);',
    );
    expect(css).toContain(
      '--text-title: calc(var(--agent-base-size) + 0.25rem);',
    );
    expect(css).toContain(
      '--openui-font-body: var(--agent-body-font, var(--font-body));',
    );
    expect(css).toContain(
      '--openui-text-body-default: 400 var(--text-body) / var(--agent-chat-line-height) var(--openui-font-body);',
    );
    expect(css).not.toContain('[data-text-area');
  });

  it('uses semantic type roles rather than raw Tailwind text sizes across workspace components', () => {
    const dirs = [
      'src/components/ui',
      'src/components/chat',
      'src/components/settings',
      'src/components/theme',
    ];
    const rawSize =
      /\btext-(?:xs|sm|base|lg|xl|[2-9]xl)\b|text-\[\d+(?:\.\d+)?(?:px|rem|em)\]/;
    const offenders: string[] = [];

    for (const relDir of dirs) {
      const fullDir = path.join(rootDir, relDir);
      for (const file of readdirSync(fullDir)) {
        if (!file.endsWith('.tsx') || file.endsWith('.test.tsx')) continue;
        const source = readFileSync(path.join(fullDir, file), 'utf8');
        if (rawSize.test(source)) offenders.push(`${relDir}/${file}`);
      }
    }

    expect(offenders).toEqual([]);
  });
});
