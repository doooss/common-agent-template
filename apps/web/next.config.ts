import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  // docker/web.Dockerfile 이 .next/standalone 의 server.js 로 실행한다
  output: 'standalone',
  images: { unoptimized: true },
  async headers() {
    return [
      {
        source: '/(.*)',
        headers: [
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          {
            key: 'Permissions-Policy',
            value: 'camera=(), microphone=(), geolocation=()',
          },
          { key: 'Cross-Origin-Opener-Policy', value: 'same-origin' },
          // 모델 출력(Markdown · OpenUI Image/MarkDownRenderer)의 외부 이미지 = 클릭 없는 데이터 유출 경로.
          // 렌더러마다 막는 대신 이미지 출처를 같은 출처 · data · blob 으로 제한한다.
          {
            key: 'Content-Security-Policy',
            value: "img-src 'self' data: blob:",
          },
        ],
      },
    ];
  },
};

export default nextConfig;
