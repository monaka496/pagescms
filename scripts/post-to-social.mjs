/**
 * src/content/blog/ で「今回初めて公開された記事（.md）」を検出し、
 * Bluesky（AT Protocol）および Mastodon へ自動投稿するスクリプト（追加依存なし・Node.js 標準APIのみ）
 *
 * 自動投稿対象（git diff --diff-filter=AM HEAD~1 HEAD）:
 *   1. 新規追加（A）され、draft: false（または draft 未指定）の記事
 *   2. 更新（M）され、直前コミット（HEAD~1）では draft: true だったが今回 draft: false（または未指定）になった記事
 *   ※ 公開済み記事の誤字修正・一括置換（HEAD~1 でも公開済み）はスキップします
 *
 * ローカルでのドライラン（投稿せず本文・URL・facetsのみ確認）:
 *   node scripts/post-to-social.mjs --dry-run --slug=2024-02-blog-post
 *   node scripts/post-to-social.mjs --dry-run --file=src/content/blog/150.md
 *   node scripts/post-to-social.mjs --dry-run --latest
 *   node scripts/post-to-social.mjs --dry-run   # HEAD~1..HEAD の差分（新規公開・下書き→公開）を確認
 */

import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

const SITE_URL = (process.env.SITE_URL || 'https://minecraft.monaka.dev').replace(/\/+$/, '');
const BLOG_DIR_REL = 'src/content/blog';
const BLOG_DIR_ABS = path.resolve(process.cwd(), BLOG_DIR_REL);
const DEFAULT_HASHTAGS = '#マインクラフト #マイクラ統合版';
const BLUESKY_MAX_GRAPHEMES = 300;
const MASTODON_DESCRIPTION_MAX_CHARS = 120;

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
 * YAML フロントマターから主要フィールド（title, slug, description, draft, pubDate）を抽出します。
 * 複数行ブロックスカラー（>- / |）にも対応し、ネストされた embeds 等のキーとは衝突しません。
 */
function parseFrontmatter(content) {
  const match = content.replace(/^\uFEFF/, '').match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/);
  if (!match) return {};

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
    // トップレベルのキーのみ解析（インデントされた行はスキップ）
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

  return data;
}

/**
 * 記事ファイルパスから投稿用メタ情報を読み込みます。
 * Astro の Content Collections（src/lib/posts.ts）と同じルールで slug と本番 URL を生成します。
 */
function loadArticleFromFile(relOrAbsPath) {
  const absPath = path.isAbsolute(relOrAbsPath)
    ? relOrAbsPath
    : path.resolve(process.cwd(), relOrAbsPath);

  if (!existsSync(absPath)) {
    throw new Error(`記事ファイルが見つかりません: ${relOrAbsPath}`);
  }

  const raw = readFileSync(absPath, 'utf-8');
  const fm = parseFrontmatter(raw);

  // src/lib/posts.ts と同じルール: frontmatter.slug 優先、未指定時は src/content/blog/ からの相対パス（.md 除外）
  const relFromBlogDir = path.relative(BLOG_DIR_ABS, absPath).split(path.sep).join('/');
  const fallbackSlug = relFromBlogDir.replace(/\.md$/i, '');
  const slug = String(fm.slug || fallbackSlug)
    .trim()
    .replace(/^\/+|\/+$/g, '');

  const title = String(fm.title || '').trim();
  const description = String(fm.description || '')
    .replace(/\s+/g, ' ')
    .trim();
  const draft = fm.draft === true;
  const pubDate = String(fm.pubDate || '').trim();
  const url = `${SITE_URL}/posts/${encodeURI(slug)}/`;

  return {
    filePath: path.relative(process.cwd(), absPath).split(path.sep).join('/'),
    title,
    slug,
    description,
    draft,
    pubDate,
    url,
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
 * 返り値: Array<{ status: 'A' | 'M', filePath: string }>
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
 * - 現在の記事が draft: true の場合は対象外
 * - 新規追加（A）または HEAD~1 に存在しない場合 → 投稿対象
 * - 更新（M）で HEAD~1 では draft: true だった場合 → 投稿対象
 * - 更新（M）で HEAD~1 でも公開済み（draft !== true）だった場合 → スキップ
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

  const prevFm = parseFrontmatter(prevContent);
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

    // slug フィールドで一致する記事を検索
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
 * 投稿本文を組み立てます。
 * maxGraphemes（Bluesky 用 300 など）が指定された場合、description を自動で省略して収めます。
 */
function buildPostText(article, { maxDescriptionChars = MASTODON_DESCRIPTION_MAX_CHARS, maxGraphemes = null } = {}) {
  const header = `新しい記事を公開しました！\n${article.title}`;
  const footer = `${article.url}\n${DEFAULT_HASHTAGS}`;

  let desc = article.description ? truncateGraphemes(article.description, maxDescriptionChars) : '';

  const assemble = (d) => (d ? `${header}\n\n${d}\n${footer}` : `${header}\n\n${footer}`);
  let text = assemble(desc);

  if (maxGraphemes !== null && countGraphemes(text) > maxGraphemes) {
    const baseWithoutDesc = assemble('');
    const overhead = countGraphemes(baseWithoutDesc) + 1; // description + 改行1文字
    const availableForDesc = maxGraphemes - overhead;

    if (availableForDesc >= 15 && desc) {
      desc = truncateGraphemes(article.description, availableForDesc);
      text = assemble(desc);
    } else {
      text = baseWithoutDesc;
    }

    if (countGraphemes(text) > maxGraphemes) {
      // タイトルが非常に長い場合の最終フォールバック
      const titleBudget = Math.max(
        10,
        maxGraphemes - countGraphemes(`新しい記事を公開しました！\n\n\n${footer}`)
      );
      const shortTitle = truncateGraphemes(article.title, titleBudget);
      text = `新しい記事を公開しました！\n${shortTitle}\n\n${footer}`;
    }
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

/**
 * Bluesky へ投稿します。
 */
async function postToBluesky(article, dryRun) {
  const handle = (process.env.BLUESKY_HANDLE || '').trim();
  const appPassword = (process.env.BLUESKY_APP_PASSWORD || '').trim();
  const text = buildPostText(article, { maxGraphemes: BLUESKY_MAX_GRAPHEMES });
  const facets = buildBlueskyFacets(text);

  if (dryRun) {
    console.log('\n[Bluesky][DRY-RUN] 投稿予定テキスト（' + countGraphemes(text) + ' / 300 graphemes）:');
    console.log('----------------------------------------');
    console.log(text);
    console.log('----------------------------------------');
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
  console.log(`[Bluesky] 投稿成功: ${created.uri || '(uri なし)'}`);
  return { status: 'posted' };
}

/**
 * Mastodon へ投稿します。
 */
async function postToMastodon(article, dryRun) {
  const instanceUrl = (process.env.MASTODON_INSTANCE_URL || '').trim().replace(/\/+$/, '');
  const accessToken = (process.env.MASTODON_ACCESS_TOKEN || '').trim();
  const text = buildPostText(article, { maxDescriptionChars: MASTODON_DESCRIPTION_MAX_CHARS });

  if (dryRun) {
    console.log('\n[Mastodon][DRY-RUN] 投稿予定テキスト（' + countGraphemes(text) + ' 文字）:');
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

  for (const change of targetChanges) {
    let article;
    try {
      article = loadArticleFromFile(change.filePath);
    } catch (error) {
      console.error(`[social-post] 記事の読み込みに失敗しました (${change.filePath}):`, error);
      hadError = true;
      continue;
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

  if (hadError) {
    process.exitCode = 1;
  }
}

main().catch((error) => {
  console.error('[social-post] 予期しないエラーが発生しました:', error);
  process.exit(1);
});
