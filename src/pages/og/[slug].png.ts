import type { APIRoute, GetStaticPaths } from 'astro';
import { generateArticleOgPng } from '@/lib/ogImage';
import { getPublishedPosts } from '@/lib/posts';
import type { BlogPost } from '@/types/blog';

export const getStaticPaths: GetStaticPaths = async () => {
  const posts = await getPublishedPosts();
  return posts.map((post) => ({
    params: { slug: post.slug },
    props: { post },
  }));
};

/**
 * ビルド時に各記事専用のOGP画像（1200x630 PNG）を自動生成する静的エンドポイント
 * 出力URL: /og/[slug].png
 */
export const GET: APIRoute = async ({ params, props, site, url }) => {
  let post = (props as { post?: BlogPost } | undefined)?.post;

  if (!post && params.slug) {
    const posts = await getPublishedPosts();
    post = posts.find((item) => item.slug === params.slug);
  }

  if (!post) {
    return new Response('Not Found', { status: 404 });
  }

  const baseUrl = (site ?? new URL(url.origin)).toString();
  const pngBuffer = await generateArticleOgPng({
    title: post.title,
    category: post.category,
    categorySlug: post.categorySlug,
    date: post.date,
    tags: post.tags,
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
