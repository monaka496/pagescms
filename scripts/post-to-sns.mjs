/**
 * 新規公開記事（src/content/blog/*.md）を X / Mastodon / Bluesky へ自動投稿するスクリプト（雛形）
 *
 * 使い方（ローカル確認）:
 *   node scripts/post-to-sns.mjs --dry-run
 *   node scripts/post-to-sns.mjs --slug=2024-02-blog-post --dry-run
 *
 * 必要な環境変数（GitHub Actions では Secrets から注入）:
 *   - SITE_URL
 *   - X:        X_API_KEY, X_API_SECRET, X_ACCESS_TOKEN, X_ACCESS_TOKEN_SECRET
 *   - Mastodon: MASTODON_INSTANCE_URL, MASTODON_ACCESS_TOKEN
 *   - Bluesky:  BLUESKY_HANDLE, BLUESKY_APP_PASSWORD
 */

import { createHmac, randomBytes } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

const BLOG_DIR = path.resolve(process.cwd(), 'src', 'content', 'blog');

// カテゴリ別の自動付与ハッシュタグ設定
const CATEGORY_HASHTAGS = {
  サバイバル: ['#マイクラ統合版', '#マインクラフト', '#マイクラサバイバル'],
  自動化装置: ['#マイクラ統合版', '#マインクラフト', '#レッドストーン', '#マイクラ装置'],
  建築: ['#マイクラ統合版', '#マインクラフト', '#マイクラ建築'],
  コマンド: ['#マイクラ統合版', '#マインクラフト', '#マイクラコマンド'],
  サーバー構築: ['#マイクラ統合版', '#マインクラフト', '#マイクラサーバー', '#BDS'],
};

const DEFAULT_HASHTAGS = ['#マイクラ統合版', '#マインクラフト', '#Minecraft'];

function parseCliArgs() {
  const args = process.argv.slice(2);
  let slug = (process.env.TARGET_SLUG || '').trim();
  let dryRun = String(process.env.DRY_RUN || '').toLowerCase() === 'true';

  for (const arg of args) {
    if (arg === '--dry-run') dryRun = true;
    if (arg.startsWith('--slug=')) slug = arg.slice('--slug='.length).trim();
  }
  return { slug, dryRun };
}

/**
 * シンプルな YAML フロントマターパーサー（外部依存なし）
 */
function parseFrontmatter(content) {
  const match = content.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (!match) return {};
  const lines = match[1].split(/\r?\n/);
  const data = {};
  let currentListKey = null;

  const unquote = (raw) => {
    const trimmed = raw.trim();
    if (
      (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
      (trimmed.startsWith("'") && trimmed.endsWith("'"))
    ) {
      return trimmed.slice(1, -1).replace(/\\"/g, '"');
    }
    return trimmed;
  };

  for (const line of lines) {
    const listMatch = line.match(/^\s+-\s+(.*)$/);
    if (listMatch && currentListKey) {
      if (!Array.isArray(data[currentListKey])) data[currentListKey] = [];
      data[currentListKey].push(unquote(listMatch[1]));
      continue;
    }

    const kvMatch = line.match(/^([a-zA-Z0-9_-]+):\s*(.*)$/);
    if (!kvMatch) continue;
    const [, key, rawVal] = kvMatch;
    const val = rawVal.trim();

    if (val === '') {
      currentListKey = key;
      data[key] = [];
    } else if (val === '[]') {
      currentListKey = null;
      data[key] = [];
    } else if (val === 'true' || val === 'false') {
      currentListKey = null;
      data[key] = val === 'true';
    } else {
      currentListKey = null;
      data[key] = unquote(val);
    }
  }

  return data;
}

/**
 * src/content/blog/*.md から投稿対象の公開記事（スラッグ指定または最新の1件）を取得します。
 */
function loadTargetArticle(targetSlug) {
  const files = readdirSync(BLOG_DIR).filter((name) => name.endsWith('.md'));
  const articles = [];

  for (const fileName of files) {
    const raw = readFileSync(path.join(BLOG_DIR, fileName), 'utf-8');
    const fm = parseFrontmatter(raw);
    if (fm.draft === true) continue;

    const slug = (typeof fm.slug === 'string' && fm.slug) || fileName.replace(/\.md$/i, '');
    articles.push({
      title: typeof fm.title === 'string' ? fm.title : '無題の記事',
      slug,
      date: typeof fm.pubDate === 'string' ? fm.pubDate : '',
      category: typeof fm.category === 'string' ? fm.category : 'サバイバル',
      tags: Array.isArray(fm.tags) ? fm.tags : [],
      description: typeof fm.description === 'string' ? fm.description : '',
    });
  }

  articles.sort((a, b) => b.date.localeCompare(a.date));
  if (articles.length === 0) return null;

  if (targetSlug) {
    return articles.find((a) => a.slug === targetSlug) ?? null;
  }
  return articles[0];
}

function buildHashtags(category, tags) {
  const baseTags = CATEGORY_HASHTAGS[category] ?? DEFAULT_HASHTAGS;
  const articleTags = tags
    .slice(0, 2)
    .map((t) => `#${t.replace(/[\s#]+/g, '')}`)
    .filter((t) => t.length > 1);

  return Array.from(new Set([...baseTags, ...articleTags])).slice(0, 5);
}

function buildPostText(article, siteUrl, maxLength = 260) {
  const url = `${siteUrl.replace(/\/+$/, '')}/posts/${article.slug}`;
  const hashtags = buildHashtags(article.category, article.tags).join(' ');
  const summary = article.description ? `\n${article.description}` : '';
  let text = `【新着記事】${article.title}${summary}\n\n${url}\n\n${hashtags}`;

  if (text.length > maxLength && summary) {
    text = `【新着記事】${article.title}\n\n${url}\n\n${hashtags}`;
  }
  return text;
}

async function postToX(text) {
  const apiKey = (process.env.X_API_KEY || '').trim();
  const apiSecret = (process.env.X_API_SECRET || '').trim();
  const accessToken = (process.env.X_ACCESS_TOKEN || '').trim();
  const accessTokenSecret = (process.env.X_ACCESS_TOKEN_SECRET || '').trim();

  if (!apiKey || !apiSecret || !accessToken || !accessTokenSecret) {
    console.log('[X] Secrets が未設定のためスキップしました。');
    return;
  }

  const endpoint = 'https://api.x.com/2/tweets';
  const encode = (v) =>
    encodeURIComponent(String(v)).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);

  const oauthParams = {
    oauth_consumer_key: apiKey,
    oauth_nonce: randomBytes(16).toString('hex'),
    oauth_signature_method: 'HMAC-SHA1',
    oauth_timestamp: Math.floor(Date.now() / 1000).toString(),
    oauth_token: accessToken,
    oauth_version: '1.0',
  };

  const paramString = Object.keys(oauthParams)
    .sort()
    .map((k) => `${encode(k)}=${encode(oauthParams[k])}`)
    .join('&');
  const signatureBase = `POST&${encode(endpoint)}&${encode(paramString)}`;
  const signingKey = `${encode(apiSecret)}&${encode(accessTokenSecret)}`;
  const signature = createHmac('sha1', signingKey).update(signatureBase).digest('base64');

  const authHeader =
    'OAuth ' +
    Object.entries({ ...oauthParams, oauth_signature: signature })
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([k, v]) => `${encode(k)}="${encode(v)}"`)
      .join(', ');

  const res = await fetch(endpoint, {
    method: 'POST',
    headers: {
      Authorization: authHeader,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ text }),
  });

  if (!res.ok) {
    const body = await res.text();
    throw new Error(`[X] 投稿失敗 (${res.status}): ${body}`);
  }
  console.log('[X] 投稿が完了しました。');
}

async function postToMastodon(text) {
  const instanceUrl = (process.env.MASTODON_INSTANCE_URL || '').trim().replace(/\/+$/, '');
  const accessToken = (process.env.MASTODON_ACCESS_TOKEN || '').trim();

  if (!instanceUrl || !accessToken) {
    console.log('[Mastodon] Secrets が未設定のためスキップしました。');
    return;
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
    }),
  });

  if (!res.ok) {
    const body = await res.text();
    throw new Error(`[Mastodon] 投稿失敗 (${res.status}): ${body}`);
  }
  console.log('[Mastodon] 投稿が完了しました。');
}

async function postToBluesky(text) {
  const handle = (process.env.BLUESKY_HANDLE || '').trim();
  const appPassword = (process.env.BLUESKY_APP_PASSWORD || '').trim();

  if (!handle || !appPassword) {
    console.log('[Bluesky] Secrets が未設定のためスキップしました。');
    return;
  }

  const sessionRes = await fetch('https://bsky.social/xrpc/com.atproto.server.createSession', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ identifier: handle, password: appPassword }),
  });

  if (!sessionRes.ok) {
    const body = await sessionRes.text();
    throw new Error(`[Bluesky] ログイン失敗 (${sessionRes.status}): ${body}`);
  }

  const session = await sessionRes.json();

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
    throw new Error(`[Bluesky] 投稿失敗 (${postRes.status}): ${body}`);
  }
  console.log('[Bluesky] 投稿が完了しました。');
}

async function main() {
  const { slug, dryRun } = parseCliArgs();
  const siteUrl = (process.env.SITE_URL || 'https://minecraft.monaka.dev').trim();

  const article = loadTargetArticle(slug);
  if (!article) {
    console.log(
      slug
        ? `[post-to-sns] スラッグ "${slug}" に一致する公開記事が見つかりませんでした。`
        : '[post-to-sns] 投稿対象の公開記事が見つかりませんでした。'
    );
    return;
  }

  const postText = buildPostText(article, siteUrl);
  console.log('--- 生成されたSNS投稿テキスト ---');
  console.log(postText);
  console.log('---------------------------------');

  if (dryRun) {
    console.log('[post-to-sns] DRY_RUN モードのため、実際の投稿はスキップしました。');
    return;
  }

  await postToX(postText);
  await postToMastodon(postText);
  await postToBluesky(postText);
}

main().catch((error) => {
  console.error('[post-to-sns] エラー:', error);
  process.exit(1);
});
