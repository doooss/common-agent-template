import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

/** UUID v4. `crypto.randomUUID` 은 secure context(HTTPS · localhost)에서만 있다 — LAN IP 의 http 에서도 동작하게. */
export function randomId(): string {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  return uuidFromRandomValues();
}

/**
 * 라이브러리(OpenUI 인용 툴팁 등)가 `crypto.randomUUID` 를 직접 부르므로 비보안 컨텍스트에서 한 번 채운다.
 * 클라이언트 진입점(providers)에서 호출.
 */
export function ensureRandomUUID(): void {
  if (typeof crypto === 'undefined' || typeof crypto.randomUUID === 'function')
    return;
  Object.defineProperty(crypto, 'randomUUID', {
    value: uuidFromRandomValues,
    configurable: true,
    writable: true,
  });
}

function uuidFromRandomValues(): `${string}-${string}-${string}-${string}-${string}` {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6]! & 0x0f) | 0x40;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0'));
  return `${hex.slice(0, 4).join('')}-${hex.slice(4, 6).join('')}-${hex.slice(6, 8).join('')}-${hex.slice(8, 10).join('')}-${hex.slice(10).join('')}`;
}

export function getErrorMessage(
  error: unknown,
  fallback = '요청 처리 중 오류가 발생했습니다.',
): string {
  if (error instanceof Error && error.message.trim()) return error.message;
  if (typeof error === 'string' && error.trim()) return error;
  return fallback;
}

export function formatRelativeTime(value: string, locale = 'ko'): string {
  const timestamp = new Date(value).getTime();
  if (!Number.isFinite(timestamp)) return '';
  // 저장 시각이 지금보다 늦을 수 있다(시계가 뒤로 감) — 미래("N시간 후")로 보이지 않게 지금으로 맞춘다
  const seconds = Math.min(0, Math.floor((timestamp - Date.now()) / 1000));
  const formatter = new Intl.RelativeTimeFormat(locale, {
    numeric: 'auto',
    style: 'short',
  });
  if (Math.abs(seconds) < 60) return formatter.format(0, 'second');
  if (Math.abs(seconds) < 3600)
    return formatter.format(Math.trunc(seconds / 60), 'minute');
  if (Math.abs(seconds) < 86400)
    return formatter.format(Math.trunc(seconds / 3600), 'hour');
  return formatter.format(Math.trunc(seconds / 86400), 'day');
}
