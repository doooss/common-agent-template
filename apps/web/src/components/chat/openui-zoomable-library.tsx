'use client';

import { defineComponent, type Library } from '@openuidev/react-lang';
import {
  openuiChatLibrary,
  openuiLibrary,
} from '@openuidev/react-ui/genui-lib';
import { ZoomableImage } from './zoomable-image';

/**
 * Swaps OpenUI's ImageBlock for one that opens a full-screen viewer, keeping its schema,
 * prompt text and renderer. Only ImageBlock: the inline `Image` also sits inside
 * OptionCards, where a zoom button would nest in the card's own button.
 */
function withZoomableImageBlock<L extends Required<Library>>(library: L) {
  const base = library.components.ImageBlock;
  if (!base) return library;
  const Original = base.component;
  const ImageBlock = defineComponent({
    name: base.name,
    props: base.props,
    description: base.description,
    component: (renderProps) => {
      const src =
        typeof renderProps.props.src === 'string' ? renderProps.props.src : '';
      if (!src) return <Original {...renderProps} />;
      const alt =
        typeof renderProps.props.alt === 'string'
          ? renderProps.props.alt
          : undefined;
      return (
        <ZoomableImage src={src} alt={alt} className="flex min-w-0 flex-1">
          <Original {...renderProps} />
        </ZoomableImage>
      );
    },
  });
  return library.extend({ components: { override: [ImageBlock] } });
}

// Module scope: parsers memoize by library identity.
export const zoomableOpenuiLibrary = withZoomableImageBlock(openuiLibrary);
export const zoomableOpenuiChatLibrary =
  withZoomableImageBlock(openuiChatLibrary);
