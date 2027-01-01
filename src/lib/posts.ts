import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { Page } from 'astro';
import { getCollection, type CollectionEntry } from 'astro:content';
import { getCategoryMeta, getCategorySlug, PRESET_CATEGORIES } from '@/lib/categories';
import { renderMarkdown } from '@/lib/markdown';
import type { BlogPost, BlogPostDetail, CategoryMeta } from '@/types/blog';

/** 一覧ページあたりの最大記事表示数 */
export const POSTS_PER_PAGE = 12;

export interface TagSummary {
  name: string;
  count: number;
}

type BlogEntry = CollectionEntry<'blog'>;

// 静的ビルド時の重複変換を避けるキャッシュ（開発モードでは常に最新ファイルを反映）
let cachedPostsPromise: Promise<BlogPost[]> | null = null;
const cachedEntriesBySlug = new Map<string, BlogEntry>();
const cachedPostDetails = new Map<string, Promise<BlogPostDetail>>();

function isDevMode(): boolean {
  return Boolean(import.meta.env.DEV);
}

/**
 * 優先順位に沿って記事のサムネイル／OGP画像パスを決定します。
 * 1. フロントマターの image（coverImage）
 * 2. 本文 Markdown 内の1枚目の画像（firstImage）
 * 3. Satori + sharp で自動生成する記事別OGP画像（/og/[slug].png）
 */
export function resolveArticleThumbnail(
  slug: string,
  coverImage: string | null,
  firstImage: string | null
): string {
  return coverImage || firstImage || `/og/${slug}.png`;
}

/**
 * Markdown 本文から最初に出現する画像のURL／パスを抽出します。
 */
function extractFirstImageFromMarkdown(markdown: string): string | null {
  const match = markdown.match(/!\[[^\]]*\]\(([^)\s]+)\)/);
  if (match?.[1]) return match[1].trim();
  const htmlMatch = markdown.match(/<img\b[^>]*src=["']([^"']+)["']/i);
  return htmlMatch?.[1] ? htmlMatch[1].trim() : null;
}

/**
 * YYYY-MM-DD または ISO8601 文字列をサイトマップ向けの ISO8601 形式へ正規化します。
 */
function toIsoDate(value: string): string {
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return `${value}T00:00:00.000Z`;
  }
  const parsed = new Date(value);
  if (!Number.isNaN(parsed.getTime())) {
    return parsed.toISOString();
  }
  return new Date().toISOString();
}

/**
 * `@astrojs/sitemap` の serialize() から参照するページ別 lastmod マップを書き出します。
 */
async function writeSitemapLastmodMap(posts: BlogPost[]): Promise<void> {
  try {
    const lastmodByPath: Record<string, string> = {};

    const latestOverall = posts.reduce<string | null>((latest, post) => {
      const candidate = toIsoDate(post.updatedAt || post.date);
      return !latest || candidate > latest ? candidate : latest;
    }, null);

    if (latestOverall) {
      lastmodByPath['/'] = latestOverall;
      lastmodByPath['/tags'] = latestOverall;
      lastmodByPath['/tags/'] = latestOverall;
    }

    const categoryLatest = new Map<string, string>();
    const tagLatest = new Map<string, string>();
    for (const post of posts) {
      const postLastmod = toIsoDate(post.updatedAt || post.date);
      lastmodByPath[`/posts/${post.slug}`] = postLastmod;
      lastmodByPath[`/posts/${post.slug}/`] = postLastmod;

      const currentCatLatest = categoryLatest.get(post.categorySlug);
      if (!currentCatLatest || postLastmod > currentCatLatest) {
        categoryLatest.set(post.categorySlug, postLastmod);
      }

      for (const tag of post.tags) {
        const currentTagLatest = tagLatest.get(tag);
        if (!currentTagLatest || postLastmod > currentTagLatest) {
          tagLatest.set(tag, postLastmod);
        }
      }
    }

    for (const [catSlug, lastmod] of categoryLatest.entries()) {
      lastmodByPath[`/category/${catSlug}`] = lastmod;
      lastmodByPath[`/category/${catSlug}/`] = lastmod;
    }

    for (const [tag, lastmod] of tagLatest.entries()) {
      const encodedTag = encodeURIComponent(tag);
      lastmodByPath[`/tags/${encodedTag}`] = lastmod;
      lastmodByPath[`/tags/${encodedTag}/`] = lastmod;
    }

    const metaPath = path.resolve(process.cwd(), '.astro', 'sitemap-lastmod.json');
    await mkdir(path.dirname(metaPath), { recursive: true });
    await writeFile(metaPath, JSON.stringify(lastmodByPath, null, 2), 'utf-8');
  } catch (error) {
    console.warn('[posts] sitemap-lastmod.json の書き出しをスキップしました:', error);
  }
}

/**
 * Astro Content Collections のエントリを BlogPost 型へ変換します。
 */
function mapEntryToBlogPost(entry: BlogEntry): BlogPost {
  const data = entry.data;
  const fallbackSlug = entry.id.replace(/\.md$/i, '');
  const slug = data.slug || fallbackSlug;
  const body = entry.body ?? '';
  const coverImage = data.image ?? null;
  const firstImage = extractFirstImageFromMarkdown(body);
  const thumbnail = resolveArticleThumbnail(slug, coverImage, firstImage);
  const date = data.pubDate || new Date().toISOString().slice(0, 10);
  const updatedAt = toIsoDate(data.updatedDate || date);
  const category = data.category || 'サバイバル';

  return {
    id: entry.id,
    title: data.title,
    slug,
    published: !data.draft,
    date,
    updatedAt,
    category,
    categorySlug: getCategorySlug(category),
    tags: data.tags ?? [],
    description: data.description ?? '',
    coverImage,
    firstImage,
    thumbnail,
    embeds: data.embeds ?? [],
  };
}

/**
 * 公開済み（draft !== true）の記事一覧を公開日の降順で取得します。
 */
export async function getPublishedPosts(): Promise<BlogPost[]> {
  if (!isDevMode() && cachedPostsPromise) {
    return cachedPostsPromise;
  }

  const fetchPromise = (async () => {
    const entries = await getCollection('blog', ({ data }) => !data.draft);
    cachedEntriesBySlug.clear();

    const posts = entries
      .map((entry) => {
        const post = mapEntryToBlogPost(entry);
        cachedEntriesBySlug.set(post.slug, entry);
        return post;
      })
      .sort((a, b) => {
        const byDate = b.date.localeCompare(a.date);
        if (byDate !== 0) return byDate;
        return a.slug.localeCompare(b.slug);
      });

    if (!isDevMode() && posts.length > 0) {
      await writeSitemapLastmodMap(posts);
    }
    return posts;
  })();

  if (!isDevMode()) {
    cachedPostsPromise = fetchPromise;
  }

  return fetchPromise;
}

/**
 * 記事メタデータから Markdown 本文・HTML・目次を生成します。
 */
export async function getPostDetail(target: BlogPost): Promise<BlogPostDetail> {
  if (!isDevMode()) {
    const existing = cachedPostDetails.get(target.slug);
    if (existing) return existing;
  }

  const detailPromise = (async () => {
    let entry = cachedEntriesBySlug.get(target.slug);
    if (!entry) {
      await getPublishedPosts();
      entry = cachedEntriesBySlug.get(target.slug);
    }

    const rawMarkdown = (entry?.body ?? '').trim();
    const rendered = await renderMarkdown(rawMarkdown, { embeds: target.embeds });
    const firstImage = target.firstImage || extractFirstImageFromMarkdown(rawMarkdown);
    const thumbnail = resolveArticleThumbnail(target.slug, target.coverImage, firstImage);

    return {
      ...target,
      firstImage,
      thumbnail,
      markdown: rawMarkdown,
      ...rendered,
    };
  })();

  if (!isDevMode()) {
    cachedPostDetails.set(target.slug, detailPromise);
  }

  return detailPromise;
}

/**
 * スラッグから記事詳細（本文Markdown・HTML・自動生成目次付き）を取得します。
 */
export async function getPostDetailBySlug(slug: string): Promise<BlogPostDetail | null> {
  const posts = await getPublishedPosts();
  const target = posts.find((p) => p.slug === slug);
  if (!target) return null;
  return getPostDetail(target);
}

/**
 * カテゴリごとの記事数とメタ情報一覧を返します。
 * プリセットカテゴリを先頭に並べ、記事側で追加された任意カテゴリも自動的に含めます。
 */
export function getCategorySummaries(
  posts: BlogPost[]
): Array<{ meta: CategoryMeta; count: number }> {
  const countMap = new Map<string, { meta: CategoryMeta; count: number }>();

  for (const preset of PRESET_CATEGORIES) {
    countMap.set(preset.slug, { meta: preset, count: 0 });
  }

  for (const post of posts) {
    const meta = getCategoryMeta(post.category);
    const existing = countMap.get(meta.slug);
    if (existing) {
      existing.count += 1;
    } else {
      countMap.set(meta.slug, { meta, count: 1 });
    }
  }

  return Array.from(countMap.values());
}

/**
 * 公開記事に含まれるタグ一覧と記事数を件数降順・名前昇順で返します。
 */
export function getTagSummaries(posts: BlogPost[]): TagSummary[] {
  const countMap = new Map<string, number>();

  for (const post of posts) {
    for (const tag of post.tags) {
      const trimmed = tag.trim();
      if (!trimmed) continue;
      countMap.set(trimmed, (countMap.get(trimmed) ?? 0) + 1);
    }
  }

  return Array.from(countMap.entries())
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => {
      if (b.count !== a.count) return b.count - a.count;
      return a.name.localeCompare(b.name, 'ja');
    });
}

/**
 * 1ページ目のベースURLとページ番号から `/page/N` 形式のURLを生成します。
 */
export function buildPageUrl(basePath: string, pageNum: number): string {
  const normalizedBase = basePath === '/' ? '' : basePath.replace(/\/+$/, '');
  if (pageNum <= 1) {
    return normalizedBase || '/';
  }
  return `${normalizedBase}/page/${pageNum}`;
}

/**
 * Astro の `paginate()` 戻り値を `[...page]` 向けの `/page/2` 形式パラメータ＆URLへ整形します。
 */
export function formatPaginatedRoutes<
  TData,
  TParams extends Record<string, string | number | undefined>,
  TProps extends { page: Page<TData> },
>(
  routes: Array<{ params: TParams; props: TProps }>,
  basePath: string
): Array<{ params: TParams & { page: string | undefined }; props: TProps }> {
  return routes.map((route) => {
    const p = route.props.page;
    const currentPage = p.currentPage;
    const lastPage = p.lastPage;

    return {
      params: {
        ...route.params,
        page: currentPage <= 1 ? undefined : `page/${currentPage}`,
      },
      props: {
        ...route.props,
        page: {
          ...p,
          url: {
            current: buildPageUrl(basePath, currentPage),
            prev: currentPage > 1 ? buildPageUrl(basePath, currentPage - 1) : undefined,
            next: currentPage < lastPage ? buildPageUrl(basePath, currentPage + 1) : undefined,
            first: currentPage > 1 ? buildPageUrl(basePath, 1) : undefined,
            last: currentPage < lastPage ? buildPageUrl(basePath, lastPage) : undefined,
          },
        },
      },
    };
  });
}
