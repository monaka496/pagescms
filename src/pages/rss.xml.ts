import rss from '@astrojs/rss';
import type { APIRoute } from 'astro';
import { SITE_CONFIG } from '@/config/site';
import { getPublishedPosts } from '@/lib/posts';

/**
 * 公開記事一覧を出力する RSS フィード
 * 出力URL: /rss.xml
 */
export const GET: APIRoute = async (context) => {
  const posts = await getPublishedPosts();
  const site = context.site ?? new URL(SITE_CONFIG.siteUrl);

  return rss({
    title: SITE_CONFIG.title,
    description: SITE_CONFIG.description,
    site,
    customData: '<language>ja</language>',
    items: posts.map((post) => ({
      title: post.title,
      pubDate: new Date(post.date || post.updatedAt),
      description: post.description || `${post.title}の記事ページです。`,
      link: `/posts/${post.slug}/`,
      categories: [post.category, ...post.tags].filter(Boolean),
    })),
  });
};
