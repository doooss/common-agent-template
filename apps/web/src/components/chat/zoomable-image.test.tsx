import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { openuiLibrary } from '@openuidev/react-ui/genui-lib';
import { MarkdownContent } from './markdown-content';
import { OpenUIBlock } from './openui-block';
import { zoomableOpenuiLibrary } from './openui-zoomable-library';

const PNG = 'data:image/png;base64,iVBORw0KGgo=';

describe('ZoomableImage', () => {
  it('opens a markdown image in a viewer that toggles actual size and closes', () => {
    render(<MarkdownContent content={`![매출 차트](${PNG})`} />);

    fireEvent.click(
      screen.getByRole('button', { name: '매출 차트 크게 보기' }),
    );
    const dialog = screen.getByRole('dialog', { name: '매출 차트' });
    const viewerImage = dialog.querySelector('img');
    expect(viewerImage).toHaveAttribute('src', PNG);
    expect(viewerImage?.className).toContain('object-contain');

    const toggle = screen.getByRole('button', { name: '원본 크기' });
    expect(toggle).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(toggle);
    expect(screen.getByRole('button', { name: '화면에 맞춤' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(viewerImage?.className).toContain('max-w-none');

    fireEvent.click(screen.getByRole('button', { name: '닫기' }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('closes on Escape and on a click beside the image, and starts fitted again', () => {
    render(<MarkdownContent content={`![](${PNG})`} />);
    const trigger = screen.getByRole('button', { name: '이미지 크게 보기' });

    fireEvent.click(trigger);
    fireEvent.click(screen.getByRole('button', { name: '원본 크기' }));
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();

    fireEvent.click(trigger);
    expect(
      screen.getByRole('button', { name: '원본 크기' }),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('zoomable-image-stage'));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('does not offer zoom for images the markdown renderer blocks', () => {
    render(
      <MarkdownContent
        content={'![svg](data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=)'}
      />,
    );
    expect(screen.queryByRole('button', { name: /크게 보기/ })).toBeNull();
  });
});

describe('zoomable OpenUI library', () => {
  // OpenUI's ImageBlock measures its container; jsdom has no ResizeObserver.
  beforeEach(() => {
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    );
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('keeps the prompt the model sees and swaps only ImageBlock', () => {
    expect(zoomableOpenuiLibrary.prompt()).toBe(openuiLibrary.prompt());
    expect(zoomableOpenuiLibrary.components.ImageBlock).not.toBe(
      openuiLibrary.components.ImageBlock,
    );
    expect(zoomableOpenuiLibrary.components.Image).toBe(
      openuiLibrary.components.Image,
    );
  });

  it('renders a generated ImageBlock as a zoom trigger', () => {
    render(
      <OpenUIBlock
        code={`root = Card([img])\nimg = ImageBlock("${PNG}", "제품 사진")`}
        libraryKind="chat"
        isStreaming={false}
      />,
    );
    fireEvent.click(
      screen.getByRole('button', { name: '제품 사진 크게 보기' }),
    );
    expect(
      screen.getByRole('dialog', { name: '제품 사진' }),
    ).toBeInTheDocument();
  });
});
