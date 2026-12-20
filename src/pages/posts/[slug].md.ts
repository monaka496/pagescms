import type { APIRoute, GetStaticPaths } from 'astro';
import { getPostDetail, getPostDetailBySlug, getPublishedPosts } from '@/lib/posts';
import type { BlogPost } from '@/types/blog';

export const getStaticPaths: GetStaticPaths = async () => {
  const posts = await getPublishedPosts();
  return posts.map((post) => ({
    params: { slug: post.slug },
    props: { postMeta: post },
  }));
};

/**
 * AIO対策: 各記事のメタ情報＋純粋なMarkdown本文を配信する静的エンドポイント
 * 出力URL: /posts/[slug].md
 */
export const GET: APIRoute = async ({ params, props, site, url }) => {
  const postMeta = (props as { postMeta?: BlogPost } | undefined)?.postMeta;
  const slug = params.slug;

  const detail = postMeta
    ? await getPostDetail(postMeta)
    : slug
      ? await getPostDetailBySlug(slug)
      : null;

  if (!detail) {
    return new Response('Not Found', { status: 404 });
  }

  const baseUrl = site ?? new URL(url.origin);
  const canonicalUrl = new URL(`/posts/${detail.slug}/`, baseUrl).toString();
  const updatedDate = (detail.updatedAt || detail.date).slice(0, 10);
  const escapedTitle = detail.title.replace(/"/g, '\\"');
  const escapedDesc = (detail.description || '').replace(/"/g, '\\"');

  const frontmatter = [
    '---',
    `title: "${escapedTitle}"`,
    `url: "${canonicalUrl}"`,
    `date: "${detail.date}"`,
    `updated: "${updatedDate}"`,
    `category: "${detail.category}"`,
    ...(detail.tags.length > 0 ? [`tags: [${detail.tags.map((t) => `"${t}"`).join(', ')}]`] : []),
    ...(escapedDesc ? [`description: "${escapedDesc}"`] : []),
    '---',
    '',
  ].join('\n');

  const body = [
    `# ${detail.title}`,
    '',
    ...(detail.description ? [`> ${detail.description}`, ''] : []),
    `- 元記事URL: ${canonicalUrl}`,
    `- カテゴリ: ${detail.category}`,
    `- 公開日: ${detail.date}`,
    `- 最終更新日: ${updatedDate}`,
    ...(detail.tags.length > 0 ? [`- タグ: ${detail.tags.join(', ')}`] : []),
    '',
    '---',
    '',
    detail.markdown || '',
    '',
  ].join('\n');

  return new Response(`${frontmatter}${body}`, {
    status: 200,
    headers: {
      'Content-Type': 'text/markdown; charset=utf-8',
    },
  });
};
