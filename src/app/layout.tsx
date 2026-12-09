import type { Metadata, Viewport } from 'next';
import localFont from 'next/font/local';
import './globals.css';
import { Providers } from './providers';
import { themeBootScript } from '@/components/theme/theme-script';

const mono = localFont({
  src: '../../node_modules/@fontsource-variable/geist-mono/files/geist-mono-latin-wght-normal.woff2',
  variable: '--font-mono-next',
  weight: '100 900',
  display: 'swap',
});

const APP_NAME = process.env.NEXT_PUBLIC_APP_NAME?.trim() || 'Agent Studio';

export const metadata: Metadata = {
  title: `${APP_NAME} — AG-UI & OpenUI Chatbot`,
  description:
    'Pooka 디자인 시스템 기반 AG-UI · OpenUI 생성형 UI 에이전트 워크스페이스',
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#f5f4f0' },
    { media: '(prefers-color-scheme: dark)', color: '#181818' },
  ],
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="ko" suppressHydrationWarning className={mono.variable}>
      <head>
        {/* 저장된 테마를 첫 페인트 전에 적용 — 다크 사용자에게 밝은 화면이 번쩍이지 않게 */}
        <script dangerouslySetInnerHTML={{ __html: themeBootScript() }} />
      </head>
      <body className="font-body">
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
