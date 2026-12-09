import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { MarkdownContent } from './markdown-content';

describe('MarkdownContent sanitization', () => {
  it('strips dangerous schemes and protocol-relative links while keeping safe https links', () => {
    const md = [
      '[Safe](https://example.com/docs)',
      '[ProtoRel](//evil.example/phish)',
      '[Backslash](/\\evil.example/phish)',
      '[JsLink](javascript:alert(1))',
    ].join('\n\n');

    const { container } = render(<MarkdownContent content={md} />);

    const safe = screen.getByRole('link', { name: 'Safe' });
    expect(safe).toHaveAttribute('href', 'https://example.com/docs');
    expect(safe).toHaveAttribute('target', '_blank');
    expect(safe).toHaveAttribute('rel', 'noopener noreferrer');

    expect(screen.queryByRole('link', { name: 'ProtoRel' })).toBeNull();
    expect(screen.getByText('ProtoRel')).toBeInTheDocument();

    expect(screen.queryByRole('link', { name: 'Backslash' })).toBeNull();
    expect(screen.getByText('Backslash')).toBeInTheDocument();

    expect(screen.queryByRole('link', { name: 'JsLink' })).toBeNull();
    expect(screen.getByText('JsLink')).toBeInTheDocument();

    // Ensure react-markdown HAST `node` prop does not leak to DOM elements
    expect(container.querySelector('[node]')).toBeNull();
  });

  it('blocks SVG data URIs and backslash external images while allowing safe raster data URIs and same-origin paths', () => {
    const md = [
      '![svg](data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=)',
      '![bs](/\\evil.example/pixel.png)',
      '![png](data:image/png;base64,iVBORw0KGgo=)',
      '![local](/icon.png)',
    ].join('\n\n');

    render(<MarkdownContent content={md} />);

    expect(screen.getByText('[image: svg]')).toBeInTheDocument();
    expect(screen.getByText('[image: bs]')).toBeInTheDocument();
    expect(screen.getByAltText('png')).toHaveAttribute(
      'src',
      'data:image/png;base64,iVBORw0KGgo=',
    );
    expect(screen.getByAltText('local')).toHaveAttribute('src', '/icon.png');
  });

  it('does not leak the react-markdown node prop into the DOM', () => {
    const { container } = render(
      <MarkdownContent content={'para [x](/a)\n\n```\nplain\n```'} />,
    );
    expect(container.querySelector('[node]')).toBeNull();
  });

  it('styles a fenced block without a language as a block, not inline code', () => {
    const { container } = render(
      <MarkdownContent content={'use `x` here\n\n```\nplain block\n```'} />,
    );
    const inline = container.querySelector('p code');
    const block = container.querySelector('pre code');
    expect(inline?.className).toContain('font-mono');
    expect(block).not.toBeNull();
    expect(block?.className ?? '').not.toContain('bg-foreground/8');
  });
});
