'use client';

import { useState, type ReactNode } from 'react';
import * as DialogPrimitive from '@radix-ui/react-dialog';
import { Maximize2, X, ZoomIn, ZoomOut } from 'lucide-react';
import { cn } from '@/lib/utils';

interface ZoomableImageProps {
  src: string;
  alt?: string;
  /** The inline image the trigger shows; the dialog renders its own copy of `src`. */
  children: ReactNode;
  className?: string;
}

/**
 * Opens an image in a full-screen viewer. The viewer fits the image to the screen first;
 * "원본 크기" shows it at its natural size and scrolls when it is larger than the screen.
 */
export function ZoomableImage({
  src,
  alt,
  children,
  className,
}: ZoomableImageProps) {
  const [open, setOpen] = useState(false);
  const [actualSize, setActualSize] = useState(false);
  const label = alt?.trim() || '이미지';

  return (
    <DialogPrimitive.Root
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) setActualSize(false);
      }}
    >
      <DialogPrimitive.Trigger asChild>
        <button
          type="button"
          aria-label={`${label} 크게 보기`}
          className={cn(
            'group/zoom focus-visible:ring-ring relative max-w-full cursor-zoom-in rounded-md text-left focus-visible:ring-2 focus-visible:outline-none',
            className,
          )}
        >
          {children}
          <span
            aria-hidden="true"
            className="pointer-events-none absolute top-2 right-2 z-10 flex size-7 items-center justify-center rounded-md bg-black/55 text-white opacity-0 transition-opacity group-hover/zoom:opacity-100 group-focus-visible/zoom:opacity-100"
          >
            <Maximize2 className="size-3.5" />
          </span>
        </button>
      </DialogPrimitive.Trigger>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-black/80" />
        <DialogPrimitive.Content
          aria-describedby={undefined}
          className="fixed inset-0 z-50 flex flex-col outline-none"
        >
          <DialogPrimitive.Title className="sr-only">
            {label}
          </DialogPrimitive.Title>
          <div className="flex shrink-0 items-center justify-end gap-1 p-3">
            <button
              type="button"
              onClick={() => setActualSize((prev) => !prev)}
              aria-pressed={actualSize}
              className="text-body flex h-8 items-center gap-1.5 rounded-md px-2.5 text-white/90 hover:bg-white/15 focus-visible:ring-2 focus-visible:ring-white/70 focus-visible:outline-none"
            >
              {actualSize ? (
                <ZoomOut className="size-4" aria-hidden="true" />
              ) : (
                <ZoomIn className="size-4" aria-hidden="true" />
              )}
              <span>{actualSize ? '화면에 맞춤' : '원본 크기'}</span>
            </button>
            <DialogPrimitive.Close
              aria-label="닫기"
              className="flex size-8 items-center justify-center rounded-md text-white/90 hover:bg-white/15 focus-visible:ring-2 focus-visible:ring-white/70 focus-visible:outline-none"
            >
              <X className="size-4" aria-hidden="true" />
            </DialogPrimitive.Close>
          </div>
          {/* Clicks on the empty area around the image close the viewer, like the backdrop. */}
          <div
            data-testid="zoomable-image-stage"
            onClick={(event) => {
              if (event.target === event.currentTarget) setOpen(false);
            }}
            className={cn(
              'min-h-0 flex-1 overflow-auto px-4 pb-4',
              !actualSize && 'flex items-center justify-center',
            )}
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={src}
              alt={alt ?? ''}
              onClick={() => setActualSize((prev) => !prev)}
              className={cn(
                'rounded-md',
                actualSize
                  ? 'm-auto block max-w-none cursor-zoom-out'
                  : 'max-h-full max-w-full cursor-zoom-in object-contain',
              )}
            />
          </div>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
