// 흰색의 색온도 톤. 색상 토큰은 globals.css 의 `:root[data-tone='…']` 블록이 갖고,
// 여기에는 CSS 밖에서 필요한 값(설정 미리보기, OpenUI 차트 팔레트)만 둔다.
// 미리보기 hex 는 globals.css 의 oklch 값을 sRGB 로 바꾼 것이다.

export const tones = {
  natural: {
    name: 'Natural',
    detail: '4000K · 기본',
    preview: {
      lightBackground: '#fefcf9',
      lightPrimary: '#1f1d19',
      darkBackground: '#0f0e0c',
      darkSurface: '#1b1916',
      darkForeground: '#ebe9e6',
      darkInput: '#74716c',
      darkPrimary: '#eae7e3',
    },
  },
  warm: {
    name: 'Warm',
    detail: '3000K · 읽기',
    preview: {
      lightBackground: '#fff9f1',
      lightPrimary: '#2a1f17',
      darkBackground: '#120d09',
      darkSurface: '#1e1813',
      darkForeground: '#eee9e1',
      darkInput: '#787068',
      darkPrimary: '#ece3d8',
    },
  },
  cool: {
    name: 'Cool',
    detail: '6000K · 코딩',
    preview: {
      lightBackground: '#fbfdff',
      lightPrimary: '#141b24',
      darkBackground: '#0b0e12',
      darkSurface: '#15191f',
      darkForeground: '#e8ebef',
      darkInput: '#6b727a',
      darkPrimary: '#e3e8ee',
    },
  },
} as const;

export type ToneId = keyof typeof tones;

export const DEFAULT_TONE: ToneId = 'natural';

export function isToneId(value: unknown): value is ToneId {
  return typeof value === 'string' && Object.hasOwn(tones, value);
}

// OpenUI 차트 계열 색. 어두운 → 밝은 순서(OpenUI 기본 램프와 같은 방향)이고,
// 값이 없으면 OpenUI 기본 파랑 램프를 쓴다. warm 은 브랜드(globals.css --brand-h: 55)와 같은 앰버.
export const toneChartPalettes: Record<ToneId, readonly string[] | undefined> =
  {
    natural: undefined,
    warm: [
      '#5c300b',
      '#783e0b',
      '#964d09',
      '#b05f1a',
      '#cb7229',
      '#dc8748',
      '#ec9c63',
      '#f7b385',
      '#fdccac',
      '#fee2cf',
      '#fef3ec',
    ],
    cool: undefined,
  };
