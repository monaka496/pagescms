import type { APIRoute } from 'astro';
import { SITE_CONFIG } from '@/config/site';
import { getCategorySummaries, getPublishedPosts } from '@/lib/posts';
import { toDateOnly } from '@/lib/site';

/**
 * AIO対策: AIクローラーおよびLLM向けにサイト構造と公開記事一覧をMarkdown形式で配信します。
 * 出力URL: /llms.txt
 */
export const GET: APIRoute = async ({ site, url }) => {
  const baseUrl = site ?? new URL(url.origin);
  const posts = await getPublishedPosts();
  const categories = getCategorySummaries(posts);

  const lines: string[] = [
    `# ${SITE_CONFIG.title}`,
    '',
    `> ${SITE_CONFIG.description}`,
    '',
    `- サイトURL: ${new URL('/', baseUrl).toString()}`,
    `- サイトマップ: ${new URL('/sitemap-index.xml', baseUrl).toString()}`,
    `- RSSフィード: ${new URL('/rss.xml', baseUrl).toString()}`,
    `- 全文アーカイブ（LLM向け完全版）: ${new URL('/llms-full.txt', baseUrl).toString()}`,
    `- 対象テーマ: マインクラフト統合版（Bedrock Edition）の開拓記、サバイバル攻略、自動化装置、建築ログ、便利コマンド、サーバー構築・検証ログ`,
    '',
    '## カテゴリ一覧',
    '',
  ];

  for (const { meta, count } of categories) {
    const categoryUrl = new URL(`/category/${meta.slug}/`, baseUrl).toString();
    lines.push(`- [${meta.name}](${categoryUrl})（${count}件）: ${meta.description}`);
  }

  lines.push('', '## 公開記事一覧（新着順）', '');

  if (posts.length === 0) {
    lines.push('現在公開されている記事はありません。');
  } else {
    for (const post of posts) {
      const postUrl = new URL(`/posts/${post.slug}/`, baseUrl).toString();
      const mdUrl = new URL(`/posts/${post.slug}.md`, baseUrl).toString();
      const updatedDate = toDateOnly(post.updatedAt || post.date);
      const summary = post.description || `${post.title}の記事ページです。`;
      const tagsText = post.tags.length > 0 ? ` / タグ: ${post.tags.join(', ')}` : '';

      lines.push(
        `- [${post.title}](${postUrl}): ${summary}（カテゴリ: ${post.category} / 公開日: ${post.date} / 更新日: ${updatedDate}${tagsText} / [Markdown版](${mdUrl})）`
      );
    }
  }

  lines.push('');

  return new Response(lines.join('\n'), {
    status: 200,
    headers: {
      'Content-Type': 'text/plain; charset=utf-8',
    },
  });
};
