import { readFile } from 'node:fs/promises';
import path from 'node:path';
import satori from 'satori';
import sharp from 'sharp';
import { SITE_CONFIG } from '@/config/site';

interface OgImageParams {
  title: string;
  category: string;
  categorySlug: string;
  date?: string;
  tags?: string[];
  siteUrl?: string;
}

interface SatoriNode {
  type: string;
  props: Record<string, unknown>;
}

const FONT_DIR = path.resolve(process.cwd(), 'src', 'assets', 'fonts');

let cachedFontsPromise: Promise<
  Array<{ name: string; data: Buffer; weight: 400 | 700; style: 'normal' }>
> | null = null;

/**
 * ローカル配置した Noto Sans JP フォント（Bold / Regular）を読み込んでキャッシュします。
 */
async function loadJapaneseFonts() {
  if (!cachedFontsPromise) {
    cachedFontsPromise = (async () => {
      const [boldData, regularData] = await Promise.all([
        readFile(path.join(FONT_DIR, 'NotoSansJP-Bold.otf')),
        readFile(path.join(FONT_DIR, 'NotoSansJP-Regular.otf')),
      ]);
      return [
        {
          name: 'Noto Sans JP',
          data: regularData,
          weight: 400 as const,
          style: 'normal' as const,
        },
        {
          name: 'Noto Sans JP',
          data: boldData,
          weight: 700 as const,
          style: 'normal' as const,
        },
      ];
    })();
  }
  return cachedFontsPromise;
}

/**
 * 明るいマインクラフト風テーマ向けのカテゴリ別バッジカラー定義
 */
const CATEGORY_OG_COLORS: Record<string, { bg: string; text: string; border: string; accent: string }> = {
  survival: {
    bg: '#E8F5E9',
    text: '#1B5E20',
    border: '#66BB6A',
    accent: '#4CAF50',
  },
  automation: {
    bg: '#FFEBEE',
    text: '#B71C1C',
    border: '#EF5350',
    accent: '#E53935',
  },
  building: {
    bg: '#FEF3C7',
    text: '#92400E',
    border: '#F59E0B',
    accent: '#D97706',
  },
  command: {
    bg: '#F3E8FF',
    text: '#5B21B6',
    border: '#A78BFA',
    accent: '#7C3AED',
  },
  server: {
    bg: '#E0F2FE',
    text: '#075985',
    border: '#38BDF8',
    accent: '#0284C7',
  },
};

const DEFAULT_OG_COLOR = {
  bg: '#E8F5E9',
  text: '#2E7D32',
  border: '#66BB6A',
  accent: '#4CAF50',
};

/**
 * 全角・半角を考慮した見た目の文字長を計算します。
 */
function measureVisualLength(text: string): number {
  let length = 0;
  for (const ch of text) {
    length += ch.charCodeAt(0) <= 0x7f ? 0.56 : 1;
  }
  return length;
}

/**
 * 長いタイトルが枠外へはみ出さないよう、安全に文字数制限と動的フォントサイズを計算します。
 */
function fitTitleForOg(rawTitle: string): {
  displayTitle: string;
  fontSize: number;
  lineHeight: number;
} {
  const normalized = rawTitle.replace(/\s+/g, ' ').trim() || SITE_CONFIG.title;
  const maxVisualLength = 62;

  let displayTitle = normalized;
  if (measureVisualLength(normalized) > maxVisualLength) {
    let acc = 0;
    let cut = '';
    for (const ch of normalized) {
      const w = ch.charCodeAt(0) <= 0x7f ? 0.56 : 1;
      if (acc + w > maxVisualLength - 1) break;
      cut += ch;
      acc += w;
    }
    displayTitle = `${cut}…`;
  }

  const len = measureVisualLength(displayTitle);
  if (len <= 16) {
    return { displayTitle, fontSize: 54, lineHeight: 1.35 };
  }
  if (len <= 30) {
    return { displayTitle, fontSize: 44, lineHeight: 1.38 };
  }
  if (len <= 46) {
    return { displayTitle, fontSize: 36, lineHeight: 1.42 };
  }
  return { displayTitle, fontSize: 31, lineHeight: 1.44 };
}

/**
 * マイクラ草ブロック風のミニSVGアイコン（Satori用 VNode）
 */
function createGrassBlockIcon(): SatoriNode {
  return {
    type: 'svg',
    props: {
      width: 48,
      height: 48,
      viewBox: '0 0 32 32',
      children: [
        { type: 'rect', props: { width: 32, height: 32, rx: 6, fill: '#6D4C41' } },
        {
          type: 'path',
          props: {
            d: 'M0 6C0 2.68629 2.68629 0 6 0H26C29.3137 0 32 2.68629 32 6V12H26V15H21V12H15V16H10V12H5V14H0V6Z',
            fill: '#4CAF50',
          },
        },
        { type: 'rect', props: { x: 4, y: 4, width: 4, height: 4, fill: '#81C784' } },
        { type: 'rect', props: { x: 18, y: 3, width: 4, height: 4, fill: '#2E7D32' } },
        { type: 'rect', props: { x: 24, y: 6, width: 4, height: 4, fill: '#81C784' } },
        { type: 'rect', props: { x: 6, y: 19, width: 4, height: 4, fill: '#5D4037' } },
        { type: 'rect', props: { x: 19, y: 21, width: 5, height: 5, fill: '#8D6E63' } },
        { type: 'rect', props: { x: 11, y: 24, width: 4, height: 4, fill: '#4E342E' } },
      ],
    },
  };
}

/**
 * 背景にうっすら敷くピクセル方眼＋空・草・土のブロック感フレーム用SVG
 */
function createMinecraftBackdropSvg(): SatoriNode {
  const verticalLines: SatoriNode[] = [];
  for (let x = 40; x < 1200; x += 40) {
    verticalLines.push({
      type: 'line',
      props: {
        x1: x,
        y1: 0,
        x2: x,
        y2: 630,
        stroke: 'rgba(46, 125, 50, 0.08)',
        strokeWidth: 1,
      },
    });
  }

  const horizontalLines: SatoriNode[] = [];
  for (let y = 40; y < 630; y += 40) {
    horizontalLines.push({
      type: 'line',
      props: {
        x1: 0,
        y1: y,
        x2: 1200,
        y2: y,
        stroke: 'rgba(46, 125, 50, 0.08)',
        strokeWidth: 1,
      },
    });
  }

  // 右上・左下にさりげないマイクラ雲・草ブロック装飾
  const pixelDecos: SatoriNode[] = [
    // 白いブロック雲（上部）
    { type: 'rect', props: { x: 960, y: 24, width: 120, height: 24, fill: 'rgba(255,255,255,0.75)' } },
    { type: 'rect', props: { x: 1000, y: 12, width: 64, height: 16, fill: 'rgba(255,255,255,0.85)' } },
    { type: 'rect', props: { x: 120, y: 20, width: 88, height: 20, fill: 'rgba(255,255,255,0.7)' } },
    // 下部の草ブロック帯 & 土ブロック帯
    { type: 'rect', props: { x: 0, y: 586, width: 1200, height: 18, fill: '#4CAF50' } },
    { type: 'rect', props: { x: 0, y: 604, width: 1200, height: 26, fill: '#795548' } },
    { type: 'rect', props: { x: 64, y: 598, width: 28, height: 12, fill: '#4CAF50' } },
    { type: 'rect', props: { x: 240, y: 598, width: 40, height: 14, fill: '#43A047' } },
    { type: 'rect', props: { x: 520, y: 598, width: 32, height: 12, fill: '#4CAF50' } },
    { type: 'rect', props: { x: 840, y: 598, width: 44, height: 14, fill: '#43A047' } },
    { type: 'rect', props: { x: 1080, y: 598, width: 36, height: 12, fill: '#4CAF50' } },
    { type: 'rect', props: { x: 150, y: 612, width: 22, height: 10, fill: '#5D4037' } },
    { type: 'rect', props: { x: 680, y: 614, width: 26, height: 10, fill: '#5D4037' } },
    { type: 'rect', props: { x: 980, y: 610, width: 20, height: 12, fill: '#6D4C41' } },
  ];

  return {
    type: 'svg',
    props: {
      width: 1200,
      height: 630,
      viewBox: '0 0 1200 630',
      style: {
        position: 'absolute',
        top: 0,
        left: 0,
      },
      children: [...verticalLines, ...horizontalLines, ...pixelDecos],
    },
  };
}

/**
 * Satori + sharp で記事専用の 1200x630px PNG OGP画像を生成します（明るいMinecraft風デザイン）。
 */
export async function generateArticleOgPng(params: OgImageParams): Promise<Buffer> {
  const fonts = await loadJapaneseFonts();
  const palette = CATEGORY_OG_COLORS[params.categorySlug] ?? DEFAULT_OG_COLOR;
  const { displayTitle, fontSize, lineHeight } = fitTitleForOg(params.title);

  const formattedDate = params.date ? params.date.slice(0, 10).replace(/-/g, '.') : '';
  const visibleTags = (params.tags ?? []).slice(0, 3);
  let displayHost = '';
  try {
    displayHost = new URL(params.siteUrl || SITE_CONFIG.siteUrl).hostname;
  } catch {
    displayHost = SITE_CONFIG.siteUrl;
  }

  const rootNode: SatoriNode = {
    type: 'div',
    props: {
      style: {
        width: '1200px',
        height: '630px',
        display: 'flex',
        flexDirection: 'column',
        justifyContent: 'center',
        alignItems: 'center',
        background: 'linear-gradient(180deg, #B3E5FC 0%, #E1F5FE 46%, #F1F8E9 78%, #DCEDC8 100%)',
        fontFamily: '"Noto Sans JP"',
        position: 'relative',
      },
      children: [
        // ピクセル方眼 & 草・土ブロック背景
        createMinecraftBackdropSvg(),

        // メインカード（十分な左右余白を確保）
        {
          type: 'div',
          props: {
            style: {
              width: '1080px',
              height: '496px',
              display: 'flex',
              flexDirection: 'column',
              justifyContent: 'space-between',
              backgroundColor: '#FFFDF8',
              border: '4px solid #4CAF50',
              borderRadius: '20px',
              overflow: 'hidden',
              marginBottom: '18px',
              boxShadow: '0 16px 36px rgba(46, 125, 50, 0.16)',
            },
            children: [
              // カード上部の草グリーンアクセント帯
              {
                type: 'div',
                props: {
                  style: {
                    width: '1072px',
                    height: '10px',
                    background: `linear-gradient(90deg, #4CAF50 0%, ${palette.accent} 55%, #66BB6A 100%)`,
                  },
                },
              },

              // カード内コンテンツ本体（左右68pxのゆとりある余白）
              {
                type: 'div',
                props: {
                  style: {
                    width: '1072px',
                    height: '466px',
                    display: 'flex',
                    flexDirection: 'column',
                    justifyContent: 'space-between',
                    padding: '38px 68px 34px 68px',
                  },
                  children: [
                    // 上段: カテゴリバッジ & 日付
                    {
                      type: 'div',
                      props: {
                        style: {
                          width: '936px',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                        },
                        children: [
                          {
                            type: 'div',
                            props: {
                              style: {
                                display: 'flex',
                                alignItems: 'center',
                                gap: '10px',
                                backgroundColor: palette.bg,
                                border: `2px solid ${palette.border}`,
                                color: palette.text,
                                borderRadius: '9999px',
                                padding: '6px 22px',
                                fontSize: '21px',
                                fontWeight: 700,
                              },
                              children: [
                                {
                                  type: 'div',
                                  props: {
                                    style: {
                                      width: '10px',
                                      height: '10px',
                                      borderRadius: '2px',
                                      backgroundColor: palette.accent,
                                    },
                                  },
                                },
                                params.category || 'マイクラ記事',
                              ],
                            },
                          },
                          formattedDate
                            ? {
                                type: 'div',
                                props: {
                                  style: {
                                    fontSize: '20px',
                                    fontWeight: 400,
                                    color: '#78716C',
                                    letterSpacing: '0.04em',
                                  },
                                  children: formattedDate,
                                },
                              }
                            : { type: 'div', props: { style: { display: 'flex' } } },
                        ],
                      },
                    },

                    // 中段: 記事タイトル + タグ
                    {
                      type: 'div',
                      props: {
                        style: {
                          width: '936px',
                          display: 'flex',
                          flexDirection: 'column',
                          justifyContent: 'center',
                          flexGrow: 1,
                          paddingTop: '14px',
                          paddingBottom: '14px',
                          overflow: 'hidden',
                        },
                        children: [
                          {
                            type: 'div',
                            props: {
                              style: {
                                width: '936px',
                                color: '#1C1917',
                                fontSize: `${fontSize}px`,
                                fontWeight: 700,
                                lineHeight,
                                wordBreak: 'break-word',
                                overflowWrap: 'break-word',
                              },
                              children: displayTitle,
                            },
                          },
                          ...(visibleTags.length > 0
                            ? [
                                {
                                  type: 'div',
                                  props: {
                                    style: {
                                      display: 'flex',
                                      flexWrap: 'wrap',
                                      gap: '10px',
                                      marginTop: '18px',
                                    },
                                    children: visibleTags.map((tag) => ({
                                      type: 'div',
                                      props: {
                                        style: {
                                          fontSize: '18px',
                                          fontWeight: 400,
                                          color: '#57534E',
                                          backgroundColor: '#F5F5F4',
                                          border: '1.5px solid #D6D3D1',
                                          borderRadius: '8px',
                                          padding: '4px 14px',
                                        },
                                        children: `#${tag}`,
                                      },
                                    })),
                                  },
                                },
                              ]
                            : []),
                        ],
                      },
                    },

                    // 下段: サイト名（もなクラ!!）と草ブロックアイコン
                    {
                      type: 'div',
                      props: {
                        style: {
                          width: '936px',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          borderTop: '2px solid #E7E5E4',
                          paddingTop: '20px',
                        },
                        children: [
                          {
                            type: 'div',
                            props: {
                              style: {
                                display: 'flex',
                                alignItems: 'center',
                                gap: '16px',
                              },
                              children: [
                                createGrassBlockIcon(),
                                {
                                  type: 'div',
                                  props: {
                                    style: {
                                      display: 'flex',
                                      flexDirection: 'column',
                                    },
                                    children: [
                                      {
                                        type: 'div',
                                        props: {
                                          style: {
                                            fontSize: '28px',
                                            fontWeight: 700,
                                            color: '#2E7D32',
                                            lineHeight: 1.2,
                                          },
                                          children: SITE_CONFIG.title,
                                        },
                                      },
                                      {
                                        type: 'div',
                                        props: {
                                          style: {
                                            fontSize: '15px',
                                            fontWeight: 400,
                                            color: '#78716C',
                                            marginTop: '3px',
                                          },
                                          children: 'マイクラ統合版サバイバル・自動化装置・建築ログ',
                                        },
                                      },
                                    ],
                                  },
                                },
                              ],
                            },
                          },
                          {
                            type: 'div',
                            props: {
                              style: {
                                fontSize: '18px',
                                fontWeight: 400,
                                color: '#78716C',
                              },
                              children: displayHost,
                            },
                          },
                        ],
                      },
                    },
                  ],
                },
              },

              // カード下部の土ブラウン装飾ライン
              {
                type: 'div',
                props: {
                  style: {
                    width: '1072px',
                    height: '12px',
                    backgroundColor: '#795548',
                  },
                },
              },
            ],
          },
        },
      ],
    },
  };

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const svg = await satori(rootNode as any, {
    width: 1200,
    height: 630,
    fonts,
  });

  return sharp(Buffer.from(svg)).png({ quality: 92, compressionLevel: 9 }).toBuffer();
}
