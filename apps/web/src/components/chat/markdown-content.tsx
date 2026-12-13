'use client';

import React from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import rehypeHighlight from 'rehype-highlight';
import { ExternalLink } from 'lucide-react';
import { cn } from '@/lib/utils';
import { CopyButton } from './copy-button';
import { ZoomableImage } from './zoomable-image';

const SAFE_RASTER_DATA_IMAGE_RE =
  /^data:image\/(?:png|jpe?g|gif|webp|avif);base64,/i;
const SAME_ORIGIN_PATH_RE = /^\/(?![/\\]|%5[cC]|%2[fF])/;

const InsidePreContext = React.createContext(false);

function MarkdownCode({
  node: _node,
  className,
  children,
  ...props
}: React.ComponentPropsWithoutRef<'code'> & { node?: unknown }) {
  void _node;
  const inPre = React.useContext(InsidePreContext);
  if (!inPre && !className) {
    return (
      <code
        {...props}
        className="bg-foreground/8 text-foreground text-meta rounded px-1.5 py-0.5 font-mono"
      >
        {children}
      </code>
    );
  }
  return (
    <code {...props} className={cn('font-mono', className)}>
      {children}
    </code>
  );
}

function languageLabel(className: string | undefined): string | null {
  if (!className) return null;
  const match = /(?:^|\s)language-([a-z0-9+\-_]+)/i.exec(className);
  return match?.[1] ? match[1].toLowerCase() : null;
}

function extractText(node: React.ReactNode): string {
  if (typeof node === 'string') return node;
  if (Array.isArray(node)) return node.map(extractText).join('');
  if (React.isValidElement<{ children?: React.ReactNode }>(node)) {
    return extractText(node.props.children);
  }
  return '';
}

function sanitizeHref(
  raw: string | undefined,
): { href: string; external: boolean } | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith('#') || SAME_ORIGIN_PATH_RE.test(trimmed)) {
    return { href: trimmed, external: false };
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return { href: parsed.toString(), external: true };
    }
    if (parsed.protocol === 'mailto:') {
      return { href: parsed.toString(), external: false };
    }
    return null;
  } catch {
    return null;
  }
}

function transformMarkdownUrl(url: string, key: string): string {
  const trimmed = url.trim();
  if (key === 'src' && SAFE_RASTER_DATA_IMAGE_RE.test(trimmed)) {
    return trimmed;
  }
  if (trimmed.startsWith('#') || SAME_ORIGIN_PATH_RE.test(trimmed)) {
    return trimmed;
  }
  try {
    const parsed = new URL(trimmed);
    if (
      parsed.protocol === 'http:' ||
      parsed.protocol === 'https:' ||
      parsed.protocol === 'mailto:'
    ) {
      return parsed.toString();
    }
  } catch {
    return '';
  }
  return '';
}

export function MarkdownContent({ content }: { content: string }) {
  return (
    <ReactMarkdown
      remarkPlugins={[remarkGfm]}
      rehypePlugins={[rehypeHighlight]}
      urlTransform={transformMarkdownUrl}
      components={{
        pre({ node: _node, className, children, ...props }) {
          void _node;
          const codeElement = children as React.ReactElement<{
            children?: React.ReactNode;
            className?: string;
          }>;
          const codeContent = extractText(codeElement?.props?.children);
          const lang = languageLabel(codeElement?.props?.className);

          return (
            <div className="border-border bg-muted rounded-card my-3 overflow-hidden border">
              <div className="border-foreground/8 text-foreground/55 text-meta flex items-center justify-between border-b px-3 py-1.5 font-mono">
                <span>{lang ?? 'text'}</span>
                {codeContent && <CopyButton text={codeContent} />}
              </div>
              <pre
                {...props}
                className={cn(
                  'text-body overflow-x-auto p-3.5 leading-relaxed',
                  className,
                )}
              >
                <InsidePreContext.Provider value={true}>
                  {children}
                </InsidePreContext.Provider>
              </pre>
            </div>
          );
        },
        code: MarkdownCode,
        img({ node: _node, src, alt }) {
          void _node;
          const url = typeof src === 'string' ? src.trim() : '';
          if (
            SAFE_RASTER_DATA_IMAGE_RE.test(url) ||
            SAME_ORIGIN_PATH_RE.test(url)
          ) {
            return (
              <ZoomableImage
                src={url}
                alt={alt}
                className="inline-block align-top"
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={url}
                  alt={alt ?? ''}
                  className="max-w-full rounded-md"
                />
              </ZoomableImage>
            );
          }
          return (
            <span className="text-muted-foreground italic">
              [image{alt ? `: ${alt}` : ''}]
            </span>
          );
        },
        a({ node: _node, className, href, children, ...props }) {
          void _node;
          const safe = sanitizeHref(href);
          if (!safe) {
            return <span className="text-foreground">{children}</span>;
          }
          return (
            <a
              {...props}
              href={safe.href}
              target={safe.external ? '_blank' : undefined}
              rel={safe.external ? 'noopener noreferrer' : undefined}
              className={cn(
                'text-foreground hover:text-brand-hover decoration-brand inline-flex items-baseline gap-0.5 font-medium underline decoration-2 underline-offset-[3px] transition-colors',
                className,
              )}
            >
              {children}
              {safe.external && (
                <ExternalLink
                  aria-hidden="true"
                  className="text-foreground/60 inline h-[0.8em] w-[0.8em] shrink-0"
                />
              )}
            </a>
          );
        },
        p({ node: _node, className, children, ...props }) {
          void _node;
          return (
            <p {...props} className={cn('mb-3 last:mb-0', className)}>
              {children}
            </p>
          );
        },
        ul({ node: _node, className, children, ...props }) {
          void _node;
          return (
            <ul
              {...props}
              className={cn(
                'marker:text-foreground/40 mb-3 ml-5 list-disc space-y-1 last:mb-0',
                className,
              )}
            >
              {children}
            </ul>
          );
        },
        ol({ node: _node, className, children, ...props }) {
          void _node;
          return (
            <ol
              {...props}
              className={cn(
                'marker:text-foreground/40 mb-3 ml-5 list-decimal space-y-1 last:mb-0',
                className,
              )}
            >
              {children}
            </ol>
          );
        },
        h1({ node: _node, className, children, ...props }) {
          void _node;
          return (
            <h1
              {...props}
              className={cn('text-title mt-4 mb-2 first:mt-0', className)}
            >
              {children}
            </h1>
          );
        },
        h2({ node: _node, className, children, ...props }) {
          void _node;
          return (
            <h2
              {...props}
              className={cn('text-heading mt-4 mb-2 first:mt-0', className)}
            >
              {children}
            </h2>
          );
        },
        h3({ node: _node, className, children, ...props }) {
          void _node;
          return (
            <h3
              {...props}
              className={cn(
                'text-body mt-3 mb-2 font-semibold first:mt-0',
                className,
              )}
            >
              {children}
            </h3>
          );
        },
        blockquote({ node: _node, className, children, ...props }) {
          void _node;
          return (
            <blockquote
              {...props}
              className={cn(
                'border-brand/40 text-foreground/75 my-3 border-l-2 pl-4 italic',
                className,
              )}
            >
              {children}
            </blockquote>
          );
        },
        table({ node: _node, className, children, ...props }) {
          void _node;
          return (
            <div className="border-foreground/10 my-3 overflow-x-auto rounded-lg border">
              <table
                {...props}
                className={cn(
                  'text-body min-w-full [&_tbody_tr:last-child_td]:border-b-0',
                  className,
                )}
              >
                {children}
              </table>
            </div>
          );
        },
        thead({ node: _node, className, children, ...props }) {
          void _node;
          return (
            <thead {...props} className={cn('bg-foreground/[0.04]', className)}>
              {children}
            </thead>
          );
        },
        th({ node: _node, className, children, ...props }) {
          void _node;
          return (
            <th
              {...props}
              className={cn(
                'border-foreground/10 text-meta border-b px-3 py-2 text-left font-semibold',
                className,
              )}
            >
              {children}
            </th>
          );
        },
        td({ node: _node, className, children, ...props }) {
          void _node;
          return (
            <td
              {...props}
              className={cn(
                'border-foreground/8 border-b px-3 py-2',
                className,
              )}
            >
              {children}
            </td>
          );
        },
        hr({ node: _node, className, ...props }) {
          void _node;
          return (
            <hr
              {...props}
              className={cn('border-foreground/10 my-4', className)}
            />
          );
        },
      }}
    >
      {content}
    </ReactMarkdown>
  );
}
