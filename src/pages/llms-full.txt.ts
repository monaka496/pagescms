import type { APIRoute } from 'astro';
import { SITE_CONFIG } from '@/config/site';
import { getCategorySummaries, getPostDetail, getPublishedPosts } from '@/lib/posts';
import { toDateOnly } from '@/lib/site';

/**
 * AIO対策: 全公開記事の本文テキストまで含めた完全版を自動生成する静的エンドポイント
 * 出力URL: /llms-full.txt
 */
export const GET: APIRoute = async ({ site, url }) => {
  const baseUrl = site ?? new URL(url.origin);
  const posts = await getPublishedPosts();
  const categories = getCategorySummaries(posts);
  const details = await Promise.all(posts.map((post) => getPostDetail(post)));

  const lines: string[] = [
    `# ${SITE_CONFIG.title}（全記事フルテキスト版）`,
    '',
    `> ${SITE_CONFIG.description}`,
    '',
    `- サイトURL: ${new URL('/', baseUrl).toString()}`,
    `- インデックス版: ${new URL('/llms.txt', baseUrl).toString()}`,
    `- サイトマップ: ${new URL('/sitemap-index.xml', baseUrl).toString()}`,
    `- RSSフィード: ${new URL('/rss.xml', baseUrl).toString()}`,
    `- 公開記事数: ${details.length}件`,
    '',
    '## カテゴリ一覧',
    '',
  ];

  for (const { meta, count } of categories) {
    const categoryUrl = new URL(`/category/${meta.slug}/`, baseUrl).toString();
    lines.push(`- [${meta.name}](${categoryUrl})（${count}件）: ${meta.description}`);
  }

  lines.push('', '---', '', '## 全公開記事本文', '');

  if (details.length === 0) {
    lines.push('現在公開されている記事はありません。');
  } else {
    for (const detail of details) {
      const postUrl = new URL(`/posts/${detail.slug}/`, baseUrl).toString();
      const mdUrl = new URL(`/posts/${detail.slug}.md`, baseUrl).toString();
      const updatedDate = toDateOnly(detail.updatedAt || detail.date);

      lines.push(
        `### ${detail.title}`,
        '',
        `- URL: ${postUrl}`,
        `- Markdown URL: ${mdUrl}`,
        `- カテゴリ: ${detail.category}`,
        `- 公開日: ${detail.date}`,
        `- 最終更新日: ${updatedDate}`,
        ...(detail.tags.length > 0 ? [`- タグ: ${detail.tags.join(', ')}`] : []),
        ...(detail.description ? [`- 要約: ${detail.description}`] : []),
        '',
        detail.markdown || '（本文なし）',
        '',
        '---',
        ''
      );
    }
  }

  return new Response(lines.join('\n'), {
    status: 200,
    headers: {
      'Content-Type': 'text/plain; charset=utf-8',
    },
  });
};
