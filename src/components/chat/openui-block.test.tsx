import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import {
  isSafeExternalUrl,
  OpenUIBlock,
  summarizeFormState,
} from './openui-block';

describe('openui-block helpers', () => {
  it('only permits valid http and https external URLs', () => {
    expect(isSafeExternalUrl('https://example.com/path')).toBe(true);
    expect(isSafeExternalUrl('http://localhost:8000')).toBe(true);
    expect(isSafeExternalUrl('javascript:alert(1)')).toBe(false);
    expect(isSafeExternalUrl('file:///etc/passwd')).toBe(false);
    expect(isSafeExternalUrl('//evil.example')).toBe(false);
    expect(isSafeExternalUrl('not a url')).toBe(false);
  });

  it('summarizes nested form state cleanly without [object Object] and caps length', () => {
    const summary = summarizeFormState({
      prefs: {
        workspace: { value: 'Product Team' },
        topics: { value: ['metrics', 'code'] },
        meta: { value: { tier: 'pro' } },
      },
    });
    expect(summary).toContain('workspace: Product Team');
    expect(summary).toContain('topics: metrics, code');
    expect(summary).toContain('meta: {"tier":"pro"}');
    expect(summary).not.toContain('[object Object]');

    const huge = summarizeFormState({ note: 'a'.repeat(800) });
    expect(huge.length).toBeLessThan(530);
    expect(huge.endsWith('…')).toBe(true);
  });

  it('labels a cut-off block as interrupted and still renders the partial program', () => {
    render(
      <OpenUIBlock
        code={'root = Card([h])\nh = CardHeader("지표", "이번'}
        libraryKind="chat"
        isStreaming={false}
        interrupted
      />,
    );
    expect(screen.getByText(/중단됨/)).toBeInTheDocument();
    expect(screen.queryByText(/생성 중/)).toBeNull();
    // 잘린 프로그램도 받은 데까지 그린다(엄격 모드면 빈 화면)
    expect(screen.getByText('지표')).toBeInTheDocument();
  });
});
