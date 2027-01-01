/**
 * src/content/blog/ で「今回初めて公開された記事（.md）」を検出し、
 * Bluesky（AT Protocol / 外部リンクカード形式）および Mastodon（OGP 自動プレビュー）へ自動投稿するスクリプト
 * （追加依存なし・Node.js 標準APIのみ）
 *
 * 自動投稿対象（git diff --diff-filter=AM HEAD~1 HEAD）:
 *   1. 新規追加（A）され、draft: false（または draft 未指定）の記事
 *   2. 更新（M）され、直前コミット（HEAD~1）では draft: true だったが今回 draft: false（または未指定）になった記事
 *   ※ 公開済み記事の誤字修正・一括置換（HEAD~1 でも公開済み）はスキップします
 *
 * ローカルでのドライラン（投稿せず本文・URL・リンクカード画像・facetsのみ確認）:
 *   node scripts/post-to-social.mjs --dry-run --slug=2024-02-blog-post
 *   node scripts/post-to-social.mjs --dry-run --file=src/content/blog/150.md
 *   node scripts/post-to-social.mjs --dry-run --latest
 *   node scripts/post-to-social.mjs --dry-run   # HEAD~1..HEAD の差分（新規公開・下書き→公開）を確認
 */

import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

const SITE_NAME = 'もなクラ!!';
const SITE_URL = (process.env.SITE_URL || 'https://minecraft.monaka.dev').replace(/\/+$/, '');
const PING_TIMEOUT_MS = 15_000;
const INDEXNOW_ENDPOINT = 'https://api.indexnow.org/indexnow';
const BLOG_DIR_REL = 'src/content/blog';
const BLOG_DIR_ABS = path.resolve(process.cwd(), BLOG_DIR_REL);
const PUBLIC_DIR_ABS = path.resolve(process.cwd(), 'public');
const DEFAULT_HASHTAGS = '#マインクラフト #マイクラ統合版';
const BLUESKY_MAX_GRAPHEMES = 300;
/** Bluesky uploadBlob の安全な上限（公式約1MB / 976KiB 制限に合わせて 976,000 bytes） */
const BLUESKY_MAX_BLOB_BYTES = 976_000;

const IMAGE_MIME_BY_EXT = {
  '.webp': 'image/webp',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
};

const graphemeSegmenter = new Intl.Segmenter('ja', { granularity: 'grapheme' });

function countGraphemes(text) {
  let count = 0;
  for (const _ of graphemeSegmenter.segment(text)) {
    count += 1;
  }
  return count;
}

function truncateGraphemes(text, maxGraphemes) {
  if (maxGraphemes <= 0) return '';
  const segments = Array.from(graphemeSegmenter.segment(text), (s) => s.segment);
  if (segments.length <= maxGraphemes) return text;
  if (maxGraphemes === 1) return '…';
  return `${segments.slice(0, maxGraphemes - 1).join('').trimEnd()}…`;
}

function parseCliArgs() {
  const args = process.argv.slice(2);
  let dryRun = String(process.env.DRY_RUN || '').toLowerCase() === 'true';
  let target = (process.env.TARGET_ARTICLE || '').trim();
  let useLatest = false;

  for (const arg of args) {
    if (arg === '--dry-run') dryRun = true;
    else if (arg === '--latest') useLatest = true;
    else if (arg.startsWith('--file=')) target = arg.slice('--file='.length).trim();
    else if (arg.startsWith('--slug=')) target = arg.slice('--slug='.length).trim();
  }

  return { dryRun, target, useLatest };
}

/**
 * YAML フロントマターから主要フィールド（title, slug, image, draft, pubDate 等）を抽出します。
 * 先頭 UTF-8 BOM・複数行ブロックスカラー（>- / |）にも対応し、ネストされた embeds 等のキーとは衝突しません。
 */
function parseFrontmatter(content) {
  const cleaned = content.replace(/^\uFEFF/, '');
  const match = cleaned.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/);
  if (!match) return { data: {}, body: cleaned };

  const lines = match[1].split(/\r?\n/);
  const data = {};

  const unquote = (raw) => {
    const trimmed = raw.trim();
    if (
      (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
      (trimmed.startsWith("'") && trimmed.endsWith("'"))
    ) {
      return trimmed
        .slice(1, -1)
        .replace(/\\"/g, '"')
        .replace(/''/g, "'");
    }
    return trimmed;
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const kvMatch = line.match(/^([a-zA-Z0-9_-]+):\s*(.*)$/);
    if (!kvMatch) continue;

    const [, key, rawVal] = kvMatch;
    const val = rawVal.trim();

    if (/^[>|][+-]?$/.test(val)) {
      const folded = val.startsWith('>');
      const blockLines = [];
      let j = i + 1;
      while (j < lines.length && (/^\s+/.test(lines[j]) || lines[j].trim() === '')) {
        blockLines.push(lines[j].trim());
        j += 1;
      }
      i = j - 1;
      data[key] = (folded ? blockLines.join(' ') : blockLines.join('\n')).trim();
    } else if (val === 'true' || val === 'false') {
      data[key] = val === 'true';
    } else if (val !== '') {
      data[key] = unquote(val);
    }
  }

  return { data, body: cleaned.slice(match[0].length) };
}

/**
 * Markdown 本文から最初に出現する画像のパス・URLを抽出します。
 */
function extractFirstImageFromMarkdown(markdown) {
  const mdMatch = markdown.match(/!\[[^\]]*\]\(([^)\s]+)\)/);
  if (mdMatch?.[1]) return mdMatch[1].trim();
  const htmlMatch = markdown.match(/<img\b[^>]*src=["']([^"']+)["']/i);
  return htmlMatch?.[1] ? htmlMatch[1].trim() : null;
}

/**
 * 記事のアイキャッチまたは本文1枚目の画像パスを public/ 配下の実ファイルパスへ解決します。
 */
function resolveLocalPublicImage(imagePath) {
  if (!imagePath || /^https?:\/\//i.test(imagePath)) return null;

  let decoded = imagePath.trim();
  try {
    decoded = decodeURIComponent(decoded);
  } catch {
    // 不正なパーセントエンコード時はそのまま試す
  }

  const normalizedRel = decoded.replace(/^\/+/, '');
  const absPath = path.resolve(PUBLIC_DIR_ABS, normalizedRel);

  // public/ 外へのディレクトリトラバーサル防止
  if (!absPath.startsWith(PUBLIC_DIR_ABS + path.sep)) return null;
  if (!existsSync(absPath)) return null;

  const ext = path.extname(absPath).toLowerCase();
  const mimeType = IMAGE_MIME_BY_EXT[ext];
  if (!mimeType) return null;

  return {
    absPath,
    relPath: path.relative(process.cwd(), absPath).split(path.sep).join('/'),
    mimeType,
  };
}

/**
 * 記事ファイルパスから投稿用メタ情報を読み込みます。
 * Astro の Content Collections（src/lib/posts.ts）と同じルールで slug・本番 URL・サムネイル候補を解決します。
 */
function loadArticleFromFile(relOrAbsPath) {
  const absPath = path.isAbsolute(relOrAbsPath)
    ? relOrAbsPath
    : path.resolve(process.cwd(), relOrAbsPath);

  if (!existsSync(absPath)) {
    throw new Error(`記事ファイルが見つかりません: ${relOrAbsPath}`);
  }

  const raw = readFileSync(absPath, 'utf-8');
  const { data: fm, body } = parseFrontmatter(raw);

  // src/lib/posts.ts と同じルール: frontmatter.slug 優先、未指定時は src/content/blog/ からの相対パス（.md 除外）
  const relFromBlogDir = path.relative(BLOG_DIR_ABS, absPath).split(path.sep).join('/');
  const fallbackSlug = relFromBlogDir.replace(/\.md$/i, '');
  const slug = String(fm.slug || fallbackSlug)
    .trim()
    .replace(/^\/+|\/+$/g, '');

  const title = String(fm.title || '').trim();
  const draft = fm.draft === true;
  const pubDate = String(fm.pubDate || '').trim();
  const url = `${SITE_URL}/posts/${encodeURI(slug)}/`;

  // フロントマター画像（image / heroImage / cover）-> 本文1枚目の画像 の優先順で探索
  const frontmatterImage = String(fm.image || fm.heroImage || fm.cover || '').trim() || null;
  const firstBodyImage = extractFirstImageFromMarkdown(body);
  const imageCandidate = frontmatterImage || firstBodyImage;
  const localImage = resolveLocalPublicImage(imageCandidate);

  return {
    filePath: path.relative(process.cwd(), absPath).split(path.sep).join('/'),
    title,
    slug,
    draft,
    pubDate,
    url,
    imageCandidate,
    localImage,
  };
}

/**
 * src/content/blog/ 配下の全 .md ファイルを再帰的に収集します。
 */
function walkMarkdownFiles(dirAbs) {
  if (!existsSync(dirAbs)) return [];
  const results = [];
  for (const entry of readdirSync(dirAbs, { withFileTypes: true })) {
    const full = path.join(dirAbs, entry.name);
    if (entry.isDirectory()) {
      results.push(...walkMarkdownFiles(full));
    } else if (entry.isFile() && entry.name.endsWith('.md')) {
      results.push(full);
    }
  }
  return results;
}

/**
 * 直前コミット（HEAD~1）における指定ファイルの内容を取得します。
 * 存在しない場合や取得失敗時は null を返します。
 */
function readFileAtPreviousCommit(posixRelPath) {
  try {
    return execFileSync('git', ['show', `HEAD~1:${posixRelPath}`], {
      encoding: 'utf-8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  } catch {
    return null;
  }
}

/**
 * git diff --name-status --diff-filter=AM HEAD~1 HEAD で追加（A）・更新（M）された記事ファイルを抽出します。
 */
function detectChangedMarkdownFiles() {
  try {
    const stdout = execFileSync(
      'git',
      [
        '-c',
        'core.quotepath=false',
        'diff',
        '--name-status',
        '--diff-filter=AM',
        'HEAD~1',
        'HEAD',
        '--',
        BLOG_DIR_REL,
      ],
      { encoding: 'utf-8', stdio: ['ignore', 'pipe', 'pipe'] }
    );

    const results = [];
    for (const line of stdout.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      const [rawStatus, ...pathParts] = trimmed.split('\t');
      const status = rawStatus?.charAt(0);
      const filePath = pathParts.join('\t').trim();
      if ((status === 'A' || status === 'M') && filePath.endsWith('.md')) {
        results.push({ status, filePath });
      }
    }
    return results;
  } catch (error) {
    const stderr = error?.stderr ? String(error.stderr).trim() : String(error);
    console.warn(`[social-post] git diff の取得に失敗しました（初回コミットやshallow cloneの可能性）: ${stderr}`);
    return [];
  }
}

/**
 * 変更された記事（A / M）が「今回初めて公開された記事」かどうかを判定します。
 */
function judgeNewlyPublished(change, currentArticle) {
  if (currentArticle.draft) {
    return { shouldPost: false, reason: '下書き記事のためスキップ (draft: true)' };
  }

  if (change.status === 'manual') {
    return { shouldPost: true, reason: '手動指定された公開記事' };
  }

  if (change.status === 'A') {
    return { shouldPost: true, reason: '新規作成で公開' };
  }

  const prevContent = readFileAtPreviousCommit(change.filePath);
  if (prevContent === null) {
    return {
      shouldPost: false,
      reason: 'HEAD~1 の比較対象を取得できなかったため誤投稿防止でスキップ',
    };
  }

  const { data: prevFm } = parseFrontmatter(prevContent);
  if (prevFm.draft === true) {
    return { shouldPost: true, reason: '下書き (draft: true) から公開へ切り替え' };
  }

  return {
    shouldPost: false,
    reason: '公開済み記事の更新のためスキップ（HEAD~1 でも公開済み）',
  };
}

/**
 * 実行オプション（--file / --slug / --latest / git diff）から判定対象ファイルを決定します。
 */
function resolveTargetChanges({ target, useLatest }) {
  if (target) {
    if (target.endsWith('.md') && existsSync(path.resolve(process.cwd(), target))) {
      return [{ status: 'manual', filePath: target }];
    }

    const byFilename = path.join(BLOG_DIR_REL, `${target.replace(/\.md$/i, '')}.md`);
    if (existsSync(path.resolve(process.cwd(), byFilename))) {
      return [{ status: 'manual', filePath: byFilename }];
    }

    const allFiles = walkMarkdownFiles(BLOG_DIR_ABS);
    for (const absFile of allFiles) {
      const article = loadArticleFromFile(absFile);
      if (article.slug === target) {
        return [{ status: 'manual', filePath: article.filePath }];
      }
    }

    throw new Error(`指定された対象記事が見つかりませんでした: ${target}`);
  }

  if (useLatest) {
    const allArticles = walkMarkdownFiles(BLOG_DIR_ABS)
      .map((f) => loadArticleFromFile(f))
      .filter((a) => !a.draft)
      .sort((a, b) => b.pubDate.localeCompare(a.pubDate) || a.slug.localeCompare(b.slug));

    return allArticles.length > 0 ? [{ status: 'manual', filePath: allArticles[0].filePath }] : [];
  }

  return detectChangedMarkdownFiles();
}

/**
 * シンプル＆シェアされやすい投稿本文を組み立てます（description・長文定型文なし）。
 *
 * フォーマット:
 *   {title}
 *
 *   {url}
 *   #マインクラフト #マイクラ統合版
 */
function buildPostText(article, { maxGraphemes = null } = {}) {
  const footer = `${article.url}\n${DEFAULT_HASHTAGS}`;
  let title = article.title;
  let text = `${title}\n\n${footer}`;

  if (maxGraphemes !== null && countGraphemes(text) > maxGraphemes) {
    const titleBudget = Math.max(10, maxGraphemes - countGraphemes(`\n\n${footer}`));
    title = truncateGraphemes(title, titleBudget);
    text = `${title}\n\n${footer}`;
  }

  return text;
}

/**
 * Bluesky（AT Protocol）用の facets（URL リンクとハッシュタグの UTF-8 バイト範囲）を生成します。
 */
function buildBlueskyFacets(text) {
  const facets = [];
  const encoder = new TextEncoder();
  const regex = /(https?:\/\/[^\s]+)|(#[^\s#]+)/g;

  for (const match of text.matchAll(regex)) {
    const value = match[0];
    const startChar = match.index ?? 0;
    const byteStart = encoder.encode(text.slice(0, startChar)).length;
    const byteEnd = byteStart + encoder.encode(value).length;

    if (match[1]) {
      facets.push({
        index: { byteStart, byteEnd },
        features: [{ $type: 'app.bsky.richtext.facet#link', uri: value }],
      });
    } else if (match[2]) {
      facets.push({
        index: { byteStart, byteEnd },
        features: [{ $type: 'app.bsky.richtext.facet#tag', tag: value.slice(1) }],
      });
    }
  }

  return facets;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * URL パスから画像の MIME タイプを推定します。
 */
function inferMimeFromUrl(urlStr) {
  try {
    const pathname = new URL(urlStr).pathname;
    const ext = path.extname(pathname).toLowerCase();
    return IMAGE_MIME_BY_EXT[ext] || null;
  } catch {
    return null;
  }
}

/**
 * 記事の imageCandidate（/images/... や絶対URL）を本番の絶対URLへ変換します。
 */
function buildProductionImageUrl(imageCandidate) {
  if (!imageCandidate) return null;
  if (/^https?:\/\//i.test(imageCandidate)) return imageCandidate;
  let decoded = imageCandidate.trim();
  try {
    decoded = decodeURIComponent(decoded);
  } catch {
    // そのまま扱う
  }
  const normalizedRel = decoded.replace(/^\/+/, '');
  return `${SITE_URL}/${encodeURI(normalizedRel)}`;
}

/**
 * 本番記事ページの HTML を取得し、<meta property="og:image" content="..."> のURLを抽出します。
 * Cloudflare Pages のデプロイ直後で 404/5xx が返った場合は最大3回（10秒間隔）リトライします。
 */
async function fetchLiveOgImageUrl(articleUrl) {
  const maxAttempts = 3;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      console.log(`[Bluesky] 記事HTMLから og:image を取得中 (${attempt}/${maxAttempts}): ${articleUrl}`);
      const res = await fetch(articleUrl, {
        headers: { 'User-Agent': 'MonacraSocialPostBot/1.0 (+https://minecraft.monaka.dev)' },
        signal: AbortSignal.timeout(PING_TIMEOUT_MS),
      });

      if (!res.ok) {
        console.warn(`[Bluesky] 記事HTMLの取得に失敗しました (HTTP ${res.status}): ${articleUrl}`);
        if ((res.status === 404 || res.status >= 500) && attempt < maxAttempts) {
          console.log('[Bluesky] デプロイ反映待ちのため 10 秒後に再試行します...');
          await sleep(10_000);
          continue;
        }
        return null;
      }

      const html = await res.text();
      const metaMatch =
        html.match(/<meta\b[^>]*property=["']og:image["'][^>]*content=["']([^"']+)["'][^>]*>/i) ||
        html.match(/<meta\b[^>]*content=["']([^"']+)["'][^>]*property=["']og:image["'][^>]*>/i);

      if (!metaMatch?.[1]) {
        console.warn(`[Bluesky] 記事HTML内に og:image メタタグが見つかりませんでした: ${articleUrl}`);
        return null;
      }

      const rawOgUrl = metaMatch[1].replace(/&amp;/g, '&').trim();
      const resolvedUrl = new URL(rawOgUrl, articleUrl).toString();
      console.log(`[Bluesky] og:image を検出しました (HTTP ${res.status}): ${resolvedUrl}`);
      return resolvedUrl;
    } catch (error) {
      console.warn(
        `[Bluesky] 記事HTML取得中にエラーが発生しました (${attempt}/${maxAttempts}):`,
        error instanceof Error ? error.message : error
      );
      if (attempt < maxAttempts) {
        await sleep(10_000);
      }
    }
  }
  return null;
}

/**
 * 指定URLから画像バイナリと実際の Content-Type を取得します。
 */
async function fetchRemoteImage(imageUrl) {
  try {
    console.log(`[Bluesky] サムネイル画像を取得中: ${imageUrl}`);
    const res = await fetch(imageUrl, {
      headers: { 'User-Agent': 'MonacraSocialPostBot/1.0 (+https://minecraft.monaka.dev)' },
      signal: AbortSignal.timeout(PING_TIMEOUT_MS),
    });

    const rawContentType = (res.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
    if (!res.ok) {
      console.warn(
        `[Bluesky] サムネイル画像の取得に失敗しました (HTTP ${res.status}, Content-Type: ${rawContentType || 'なし'}): ${imageUrl}`
      );
      return null;
    }

    const mimeType = rawContentType.startsWith('image/')
      ? rawContentType
      : inferMimeFromUrl(imageUrl);

    if (!mimeType || !mimeType.startsWith('image/')) {
      console.warn(
        `[Bluesky] 取得したレスポンスが画像ではありません (HTTP ${res.status}, Content-Type: ${rawContentType || 'なし'}): ${imageUrl}`
      );
      return null;
    }

    const arrayBuf = await res.arrayBuffer();
    const buffer = Buffer.from(arrayBuf);
    console.log(
      `[Bluesky] サムネイル画像を取得しました (HTTP ${res.status}, MIME: ${mimeType}, サイズ: ${(buffer.length / 1024).toFixed(1)} KB / ${buffer.length} bytes)`
    );

    return {
      source: imageUrl,
      mimeType,
      buffer,
    };
  } catch (error) {
    console.warn(
      `[Bluesky] サムネイル画像取得中にエラーが発生しました (${imageUrl}):`,
      error instanceof Error ? error.message : error
    );
    return null;
  }
}

/**
 * Bluesky 外部リンクカード用のサムネイル画像バイナリを読み込みます。
 * 優先順位（本番実行時）:
 *   1. 本番記事ページの og:image（Cloudflare Pages ビルド時に最大幅1200pxへ最適化済みの画像）
 *   2. 本番の自動生成 OGP 画像（/og/<slug>.png: 常に1200x630・100KB前後の軽量PNG）
 *   3. ローカル public/ 配下の画像（上記取得失敗時かつ 976KB 以下の場合のみ）
 */
async function loadBlueskyThumbBinary(article, dryRun) {
  const fallbackOgUrl = `${SITE_URL}/og/${encodeURI(article.slug)}.png`;

  if (dryRun) {
    const prodImageUrl = buildProductionImageUrl(article.imageCandidate) || fallbackOgUrl;
    const localInfo = article.localImage
      ? {
          source: article.localImage.relPath,
          mimeType: article.localImage.mimeType,
          buffer: readFileSync(article.localImage.absPath),
        }
      : null;
    return { prodImageUrl, fallbackOgUrl, localInfo };
  }

  // 1. 本番ページから og:image を取得（失敗時はフロントマター/本文画像から本番URLを組み立て）
  const liveOgUrl =
    (await fetchLiveOgImageUrl(article.url)) ||
    buildProductionImageUrl(article.imageCandidate) ||
    fallbackOgUrl;

  const primary = await fetchRemoteImage(liveOgUrl);
  if (primary) {
    if (primary.buffer.length <= BLUESKY_MAX_BLOB_BYTES) {
      return primary;
    }
    console.warn(
      `[Bluesky] 取得した og:image が上限超過のため代替OGP画像へフォールバックします (${primary.source}: ${(primary.buffer.length / 1024).toFixed(1)} KB > ${(BLUESKY_MAX_BLOB_BYTES / 1024).toFixed(0)} KB)`
    );
  }

  // 2. 自動生成 OGP 画像（/og/<slug>.png）へフォールバック
  if (liveOgUrl !== fallbackOgUrl) {
    const fallbackOg = await fetchRemoteImage(fallbackOgUrl);
    if (fallbackOg) {
      if (fallbackOg.buffer.length <= BLUESKY_MAX_BLOB_BYTES) {
        return fallbackOg;
      }
      console.warn(
        `[Bluesky] 代替OGP画像もサイズ上限を超過しています (${fallbackOg.source}: ${(fallbackOg.buffer.length / 1024).toFixed(1)} KB)`
      );
    }
  }

  // 3. 最終フォールバック: ローカル public/ 画像（976KB以下の場合のみ）
  if (article.localImage) {
    const buffer = readFileSync(article.localImage.absPath);
    if (buffer.length <= BLUESKY_MAX_BLOB_BYTES) {
      console.log(
        `[Bluesky] ローカル画像へフォールバックしました (${article.localImage.relPath}, MIME: ${article.localImage.mimeType}, サイズ: ${(buffer.length / 1024).toFixed(1)} KB)`
      );
      return {
        source: article.localImage.relPath,
        mimeType: article.localImage.mimeType,
        buffer,
      };
    }
    console.warn(
      `[Bluesky] ローカル画像もサイズ上限超過のため利用できません (${article.localImage.relPath}: ${(buffer.length / 1024).toFixed(1)} KB > ${(BLUESKY_MAX_BLOB_BYTES / 1024).toFixed(0)} KB)`
    );
  }

  return null;
}

/**
 * Bluesky の com.atproto.repo.uploadBlob でサムネイル画像をアップロードします。
 * 失敗時は詳細ログ（HTTPステータス・レスポンス本文・サイズ・MIME）を出力し、thumb なしで投稿を継続します。
 */
async function uploadBlueskyThumb(session, article) {
  const thumbData = await loadBlueskyThumbBinary(article, false);
  if (!thumbData) {
    console.warn('[Bluesky] 利用可能なサムネイル画像を取得できなかったため、thumb なしのリンクカードで投稿します。');
    return null;
  }

  try {
    console.log(
      `[Bluesky] uploadBlob 送信中 (source: ${thumbData.source}, Content-Type: ${thumbData.mimeType}, サイズ: ${(thumbData.buffer.length / 1024).toFixed(1)} KB / ${thumbData.buffer.length} bytes)`
    );
    const uploadRes = await fetch('https://bsky.social/xrpc/com.atproto.repo.uploadBlob', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${session.accessJwt}`,
        'Content-Type': thumbData.mimeType,
      },
      body: thumbData.buffer,
      signal: AbortSignal.timeout(PING_TIMEOUT_MS),
    });

    const responseText = await uploadRes.text();
    if (!uploadRes.ok) {
      console.error(
        `[Bluesky] uploadBlob に失敗したため thumb なしで投稿します (HTTP ${uploadRes.status}, Content-Type: ${thumbData.mimeType}, サイズ: ${thumbData.buffer.length} bytes): ${responseText}`
      );
      return null;
    }

    const uploaded = JSON.parse(responseText);
    if (!uploaded?.blob) {
      console.error(`[Bluesky] uploadBlob レスポンスに blob が含まれていません (HTTP ${uploadRes.status}): ${responseText}`);
      return null;
    }

    console.log(
      `[Bluesky] uploadBlob 成功 (HTTP ${uploadRes.status}, blob.mimeType: ${uploaded.blob.mimeType}, blob.size: ${uploaded.blob.size} bytes)`
    );
    return uploaded.blob;
  } catch (error) {
    console.error('[Bluesky] uploadBlob 中に例外が発生したため thumb なしで投稿します:', error);
    return null;
  }
}

/**
 * Bluesky へ外部リンクカード形式（app.bsky.embed.external）で投稿します。
 */
async function postToBluesky(article, dryRun) {
  const handle = (process.env.BLUESKY_HANDLE || '').trim();
  const appPassword = (process.env.BLUESKY_APP_PASSWORD || '').trim();
  const text = buildPostText(article, { maxGraphemes: BLUESKY_MAX_GRAPHEMES });
  const facets = buildBlueskyFacets(text);

  if (dryRun) {
    const preview = await loadBlueskyThumbBinary(article, true);
    const expectedMime =
      inferMimeFromUrl(preview.prodImageUrl) || preview.localInfo?.mimeType || 'image/png';
    const localNote = preview.localInfo
      ? preview.localInfo.buffer.length <= BLUESKY_MAX_BLOB_BYTES
        ? `ローカル生画像: ${preview.localInfo.source} (${(preview.localInfo.buffer.length / 1024).toFixed(1)} KB)`
        : `ローカル生画像: ${preview.localInfo.source} (${(preview.localInfo.buffer.length / 1024).toFixed(1)} KB ※上限超過のため本番最適化済み og:image を使用)`
      : 'ローカル生画像なし（本番の自動生成 /og/<slug>.png を使用）';

    console.log('\n[Bluesky][DRY-RUN] 投稿予定テキスト（' + countGraphemes(text) + ' / 300 graphemes）:');
    console.log('----------------------------------------');
    console.log(text);
    console.log('----------------------------------------');
    console.log(
      '[Bluesky][DRY-RUN] embed:',
      JSON.stringify({
        $type: 'app.bsky.embed.external',
        external: {
          uri: article.url,
          title: article.title,
          description: '',
          thumb: `<blob:${expectedMime}>`,
        },
      })
    );
    console.log('[Bluesky][DRY-RUN] 1. 本番 og:image 取得予定:', preview.prodImageUrl);
    console.log('[Bluesky][DRY-RUN] 2. 代替 OGP フォールバック:', preview.fallbackOgUrl);
    console.log('[Bluesky][DRY-RUN] 3. ' + localNote);
    console.log('[Bluesky][DRY-RUN] facets:', JSON.stringify(facets));
    return { status: 'dry-run' };
  }

  if (!handle || !appPassword) {
    console.log('[Bluesky] BLUESKY_HANDLE または BLUESKY_APP_PASSWORD が未設定のためスキップしました。');
    return { status: 'skipped' };
  }

  const sessionRes = await fetch('https://bsky.social/xrpc/com.atproto.server.createSession', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ identifier: handle, password: appPassword }),
  });

  if (!sessionRes.ok) {
    const body = await sessionRes.text();
    throw new Error(`セッション作成失敗 (${sessionRes.status}): ${body}`);
  }

  const session = await sessionRes.json();

  // 外部リンクカード（app.bsky.embed.external）を組み立て
  const thumbBlob = await uploadBlueskyThumb(session, article);
  const external = {
    uri: article.url,
    title: article.title,
    description: '',
    ...(thumbBlob ? { thumb: thumbBlob } : {}),
  };

  const postRes = await fetch('https://bsky.social/xrpc/com.atproto.repo.createRecord', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${session.accessJwt}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      repo: session.did,
      collection: 'app.bsky.feed.post',
      record: {
        $type: 'app.bsky.feed.post',
        text,
        facets,
        embed: {
          $type: 'app.bsky.embed.external',
          external,
        },
        langs: ['ja'],
        createdAt: new Date().toISOString(),
      },
    }),
  });

  if (!postRes.ok) {
    const body = await postRes.text();
    throw new Error(`投稿作成失敗 (${postRes.status}): ${body}`);
  }

  const created = await postRes.json();
  console.log(`[Bluesky] リンクカード付きで投稿成功: ${created.uri || '(uri なし)'}`);
  return { status: 'posted' };
}

/**
 * Mastodon へ投稿します（メディア添付は行わず、URL から OGP リンクカードを自動生成させる）。
 */
async function postToMastodon(article, dryRun) {
  const instanceUrl = (process.env.MASTODON_INSTANCE_URL || '').trim().replace(/\/+$/, '');
  const accessToken = (process.env.MASTODON_ACCESS_TOKEN || '').trim();
  const text = buildPostText(article);

  if (dryRun) {
    console.log('\n[Mastodon][DRY-RUN] 投稿予定テキスト（' + countGraphemes(text) + ' 文字・OGPカード自動取得）:');
    console.log('----------------------------------------');
    console.log(text);
    console.log('----------------------------------------');
    return { status: 'dry-run' };
  }

  if (!instanceUrl || !accessToken) {
    console.log('[Mastodon] MASTODON_INSTANCE_URL または MASTODON_ACCESS_TOKEN が未設定のためスキップしました。');
    return { status: 'skipped' };
  }

  const res = await fetch(`${instanceUrl}/api/v1/statuses`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      status: text,
      visibility: 'public',
      language: 'ja',
    }),
  });

  if (!res.ok) {
    const body = await res.text();
    throw new Error(`投稿失敗 (${res.status}): ${body}`);
  }

  const created = await res.json();
  console.log(`[Mastodon] 投稿成功: ${created.url || created.id || '(id なし)'}`);
  return { status: 'posted' };
}

/**
 * XML-RPC 形式（weblogUpdates.ping）の更新 Ping ペイロードを生成します。
 */
function buildWeblogPingXml() {
  const escapeXml = (str) =>
    String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<methodCall>',
    '  <methodName>weblogUpdates.ping</methodName>',
    '  <params>',
    `    <param><value>${escapeXml(SITE_NAME)}</value></param>`,
    `    <param><value>${escapeXml(`${SITE_URL}/`)}</value></param>`,
    '  </params>',
    '</methodCall>',
  ].join('\n');
}

/**
 * ブログランキング（にほんブログ村・人気ブログランキング）へ XML-RPC 更新 Ping を送信します。
 * - 環境変数に URL が設定されている対象のみ実行
 * - 1回のワークフロー実行につき各サイトへ1回のみ送信
 * - ランキング側の一時エラーやタイムアウト時は警告ログのみ出力し、ワークフロー全体は失敗させない
 */
async function sendBlogRankingPings(dryRun) {
  const targets = [
    {
      name: 'にほんブログ村',
      envKey: 'BLOGMURA_PING_URL',
      url: (process.env.BLOGMURA_PING_URL || '').trim(),
    },
    {
      name: '人気ブログランキング',
      envKey: 'WITH2_PING_URL',
      url: (process.env.WITH2_PING_URL || '').trim(),
    },
  ];

  const xmlBody = buildWeblogPingXml();

  if (dryRun) {
    console.log('\n[Ping][DRY-RUN] ブログランキング更新 Ping（ワークフロー実行につき1回）:');
    for (const target of targets) {
      console.log(
        `  - ${target.name} (${target.envKey}): ${target.url ? '設定あり -> 送信対象' : '未設定 -> スキップ'}`
      );
    }
    console.log('----------------------------------------');
    console.log(xmlBody);
    console.log('----------------------------------------');
    return;
  }

  for (const target of targets) {
    if (!target.url) {
      console.log(`[Ping][${target.name}] ${target.envKey} が未設定のためスキップしました。`);
      continue;
    }

    try {
      const res = await fetch(target.url, {
        method: 'POST',
        headers: {
          'Content-Type': 'text/xml; charset=utf-8',
        },
        body: xmlBody,
        signal: AbortSignal.timeout(PING_TIMEOUT_MS),
      });

      const responseText = (await res.text()).replace(/\s+/g, ' ').trim();
      if (res.ok) {
        console.log(
          `[Ping][${target.name}] 送信成功 (HTTP ${res.status})${responseText ? `: ${responseText.slice(0, 160)}` : ''}`
        );
      } else {
        console.warn(
          `[Ping][${target.name}] 送信失敗のため続行します (HTTP ${res.status})${responseText ? `: ${responseText.slice(0, 160)}` : ''}`
        );
      }
    } catch (error) {
      console.warn(
        `[Ping][${target.name}] 送信中にエラーまたはタイムアウトが発生したため続行します:`,
        error instanceof Error ? error.message : error
      );
    }
  }
}

/**
 * IndexNow（https://api.indexnow.org/indexnow）へ今回公開・更新された記事URLを通知します。
 * - INDEXNOW_KEY が設定されている場合のみ実行
 * - HTTP 200 または 202 を成功扱いとし、一時エラー時は警告ログのみで続行する
 */
async function sendIndexNowNotification(urls, dryRun) {
  const uniqueUrls = Array.from(new Set(urls.filter(Boolean)));
  if (uniqueUrls.length === 0) return;

  const key = (process.env.INDEXNOW_KEY || '').trim();
  let host = 'minecraft.monaka.dev';
  try {
    host = new URL(SITE_URL).host;
  } catch {
    // SITE_URL パース失敗時は既定ホストを使用
  }

  if (dryRun) {
    console.log('\n[IndexNow][DRY-RUN] 通知予定ペイロード:');
    console.log(`  - INDEXNOW_KEY: ${key ? '設定あり -> 送信対象' : '未設定 -> スキップ'}`);
    console.log(
      JSON.stringify(
        {
          host,
          key: key ? '<INDEXNOW_KEY>' : '<未設定>',
          keyLocation: `${SITE_URL}/${key ? '<INDEXNOW_KEY>' : '<未設定>'}.txt`,
          urlList: uniqueUrls,
        },
        null,
        2
      )
    );
    return;
  }

  if (!key) {
    console.log('[IndexNow] INDEXNOW_KEY が未設定のためスキップしました。');
    return;
  }

  const payload = {
    host,
    key,
    keyLocation: `${SITE_URL}/${key}.txt`,
    urlList: uniqueUrls,
  };

  try {
    const res = await fetch(INDEXNOW_ENDPOINT, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(PING_TIMEOUT_MS),
    });

    const responseText = (await res.text()).replace(/\s+/g, ' ').trim();
    if (res.status === 200 || res.status === 202) {
      console.log(
        `[IndexNow] 通知成功 (HTTP ${res.status}, ${uniqueUrls.length}件: ${uniqueUrls.join(', ')})`
      );
    } else {
      console.warn(
        `[IndexNow] 通知失敗のため続行します (HTTP ${res.status})${responseText ? `: ${responseText.slice(0, 160)}` : ''}`
      );
    }
  } catch (error) {
    console.warn(
      '[IndexNow] 通知中にエラーまたはタイムアウトが発生したため続行します:',
      error instanceof Error ? error.message : error
    );
  }
}

async function main() {
  const options = parseCliArgs();
  const targetChanges = resolveTargetChanges(options);

  if (targetChanges.length === 0) {
    console.log('[social-post] 追加・更新された記事（src/content/blog/**/*.md）はありませんでした。処理を終了します。');
    return;
  }

  console.log(
    `[social-post] 検出された変更記事 (${targetChanges.length}件): ${targetChanges
      .map((c) => `${c.filePath} [${c.status}]`)
      .join(', ')}`
  );

  let hadError = false;
  let publishedCount = 0;
  const indexNowUrls = [];

  for (const change of targetChanges) {
    let article;
    try {
      article = loadArticleFromFile(change.filePath);
    } catch (error) {
      console.error(`[social-post] 記事の読み込みに失敗しました (${change.filePath}):`, error);
      hadError = true;
      continue;
    }

    // 公開状態（draft !== true）の追加・更新記事はすべて IndexNow 通知対象に含める
    if (!article.draft && article.title) {
      indexNowUrls.push(article.url);
    }

    const judgment = judgeNewlyPublished(change, article);
    if (!judgment.shouldPost) {
      console.log(`[social-post] ${judgment.reason}: ${article.filePath}`);
      continue;
    }

    if (!article.title) {
      console.warn(`[social-post] title が空のためスキップします: ${article.filePath}`);
      continue;
    }

    publishedCount += 1;
    console.log(`\n[social-post] 投稿対象（${judgment.reason}）: "${article.title}" -> ${article.url}`);

    // Bluesky と Mastodon を独立して実行し、片方の失敗でもう片方が止まらないようにする
    try {
      await postToBluesky(article, options.dryRun);
    } catch (error) {
      hadError = true;
      console.error(`[Bluesky] 投稿中にエラーが発生しました (${article.slug}):`, error);
    }

    try {
      await postToMastodon(article, options.dryRun);
    } catch (error) {
      hadError = true;
      console.error(`[Mastodon] 投稿中にエラーが発生しました (${article.slug}):`, error);
    }
  }

  // 新規公開記事が1件以上あった場合のみ、ワークフロー実行につき各ランキングサイトへ1回だけ Ping 送信
  if (publishedCount > 0) {
    await sendBlogRankingPings(options.dryRun);
  }

  // 新規公開・更新された公開記事が1件以上あれば IndexNow へまとめて通知
  if (indexNowUrls.length > 0) {
    await sendIndexNowNotification(indexNowUrls, options.dryRun);
  }

  if (hadError) {
    process.exitCode = 1;
  }
}

main().catch((error) => {
  console.error('[social-post] 予期しないエラーが発生しました:', error);
  process.exit(1);
});
