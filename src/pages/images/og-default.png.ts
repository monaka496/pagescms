import type { APIRoute } from 'astro';
import { SITE_CONFIG } from '@/config/site';
import { generateArticleOgPng } from '@/lib/ogImage';

/**
 * トップ・固定ページ用のデフォルトOGP画像（1200x630 PNG）をビルド時に自動生成します。
 * 出力URL: /images/og-default.png
 */
export const GET: APIRoute = async ({ site, url }) => {
  const baseUrl = (site ?? new URL(url.origin)).toString();
  const pngBuffer = await generateArticleOgPng({
    title: `${SITE_CONFIG.title} — マイクラ統合版サバイバル・自動化装置・建築ログ`,
    category: 'マイクラ統合版ブログ',
    categorySlug: 'survival',
    tags: ['サバイバル', '自動化装置', '建築'],
    siteUrl: baseUrl,
  });

  return new Response(new Uint8Array(pngBuffer), {
    status: 200,
    headers: {
      'Content-Type': 'image/png',
      'Cache-Control': 'public, max-age=31536000, immutable',
    },
  });
};
