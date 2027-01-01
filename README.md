# もなクラ!!（Astro × Pages CMS × Tailwind CSS）

**Pages CMS + GitHub（Astro Content Collections / Markdown管理）** と Cloudflare Pages で運用する、マインクラフト統合版（サバイバル／自動化装置／建築ログ／コマンド／お知らせ）向け静的ブログです。

> **ご利用にあたって**
> このリポジトリは自分用の運用環境（記事データ含む）です。同じ構成でブログを作りたい方は、`src/content/blog/` と `public/` の中身を差し替えてご利用ください。

## 主な機能

- **コンテンツ管理（Pages CMS + GitHub）**:
  - 記事は `src/content/blog/<slug>.md` で管理（`.pages.yml` 設定済み）
  - iPad や PC のブラウザから [Pages CMS](https://app.pagescms.org/) に接続して記事作成・編集・画像アップロード（`public/images/uploads/`）が可能
  - アップロードされた重めの PNG/JPEG 画像も、ビルド時に `dist/images/uploads/` 内で URL を変えずに自動リサイズ＆軽量化（最大幅 1200px）
- **トップページ (`/`)**: 記事カード一覧（優先順位：フロントマター `image` → 本文1枚目の画像 → 自動生成 `/og/[slug].png`）・公開日・カテゴリバッジ・タイトル・概要・タグ＋カテゴリ絞り込みリンク
- **記事詳細ページ (`/posts/[slug]`)**:
  - GFM 対応 Markdown レンダリング（スマホ横スクロール対応テーブル・チェックリスト）
  - シンタックスハイライト＋**コピーボタン付きコードブロック**（`/fill` や `/execute` などのマイクラコマンド自動判定対応）
  - 公開日・最終更新日（`pubDate` / `updatedDate`）の両方を表示
  - 見出し（`h2` / `h3`）から自動生成する目次（TOC：PCはサイド追従、スマホは折りたたみ表示）
  - パンくずリスト・SNSシェアボタン（X / Mastodon / Bluesky / Facebook / note / はてなブックマーク）・運営者プロフィール・前後記事ナビゲーション・カテゴリ＋タグ優先抽出の関連記事（最大4件）
  - **Satori + sharp による記事別OGP画像自動生成**: ビルド時に `/og/[slug].png`（1200×630px、ローカル Noto Sans JP フォント使用）を自動生成
- **固定ページ・RSS・サイト内検索**:
  - About (`/about`)・お問い合わせ (`/contact`: SSGform 連携)・送信完了 (`/contact/thanks`: `noindex`)・プライバシーポリシー (`/privacy`)
  - RSS フィード (`/rss.xml`: `@astrojs/rss`)
  - 静的サイト内検索 (`/search`: Pagefind により `npm run build` 時に自動インデックス生成)
- **SEO / AIO 対策**:
  - `src/config/site.ts` でサイト設定を一元管理
  - `@astrojs/sitemap` による `/sitemap-index.xml` 自動生成（各記事の更新日を `lastmod` 反映）
  - 全ページの `canonical`・OGP・Twitter Card（`summary_large_image`）・JSON-LD（`WebSite` / `BlogPosting` / `BreadcrumbList`）
  - `public/robots.txt`（英語コメント・検索エンジン＆主要AIクローラー許可・`Sitemap:` 明記）
  - `public/_redirects`（旧 Blogger URL → 新 `/posts/[slug]` の 301 リダイレクト）
  - `/llms.txt`・`/llms-full.txt`・`/posts/[slug].md`（`<link rel="alternate" type="text/markdown">` 出力）

---

## 1. ローカルでの起動・ビルド方法

Notion の API キーや外部環境変数は不要です。リポジトリ単体ですぐに開発・ビルドできます。

```bash
# 依存パッケージのインストール
npm install

# 開発サーバーを起動（http://localhost:4321）
npm run dev

# 静的サイトをビルド（Astro SSG + Pagefind 検索インデックス生成 -> dist/）
npm run build

# ビルド結果のプレビュー（Pagefind 検索の動作確認）
npm run preview
```

---

## 2. Pages CMS での記事執筆（iPad / PC ブラウザ）

プロジェクトルートに `.pages.yml` を配置済みです。

1. このリポジトリを GitHub にプッシュします。
2. [app.pagescms.org](https://app.pagescms.org/) に GitHub アカウントでログインし、このリポジトリを選択します。
3. 左メニューの **「記事」** から新規記事の作成・既存記事の編集・画像アップロード（`public/images/uploads`）が行えます。
4. 保存（コミット）すると自動で GitHub にプッシュされ、Cloudflare Pages が自動で最新サイトを再ビルドします。

---

## 3. Cloudflare Pages へのデプロイ手順

1. Cloudflare ダッシュボード → **Workers & Pages** → **作成** → **Pages** → **Git に接続** を選択します。
2. ビルド設定を以下のように指定します。
   - **フレームワーク プリセット**: `Astro`
   - **ビルドコマンド**: `npm run build`
   - **ビルド出力ディレクトリ**: `dist`
3. **環境変数（Environment variables）** に以下を追加します。
   - `SITE_URL`（例: `https://minecraft.monaka.dev`）
   - `PUBLIC_SSGFORM_ENDPOINT`（必要に応じて変更。デフォルトは `https://ssgform.com/s/YyIdmuZQlhVm`）
   - `NODE_VERSION`（必要に応じて `22` を指定）

---

## 4. SNS自動投稿（GitHub Actions 雛形）の使い方

`.github/workflows/post-to-sns.yml` と `scripts/post-to-sns.mjs` を使って、`src/content/blog/*.md` の公開記事を **X / Mastodon / Bluesky** へ自動投稿できます（未設定のSNSは自動スキップされます）。

1. GitHub リポジトリの **Settings → Secrets and variables → Actions** に必要なシークレットを登録します。
   - 共通: `SITE_URL`
   - X: `X_API_KEY`, `X_API_SECRET`, `X_ACCESS_TOKEN`, `X_ACCESS_TOKEN_SECRET`
   - Mastodon: `MASTODON_INSTANCE_URL`, `MASTODON_ACCESS_TOKEN`
   - Bluesky: `BLUESKY_HANDLE`, `BLUESKY_APP_PASSWORD`
2. ローカルでも `node scripts/post-to-sns.mjs --dry-run` で投稿文を事前確認できます。

---

## 5. カスタマイズのポイント

- **サイト設定の一元管理**: `src/config/site.ts`
- **SSGform サンクスページ連携**: SSGform 管理画面のフォーム設定で、送信完了後のリダイレクト先（サンクスページURL）に `https://minecraft.monaka.dev/contact/thanks` を設定してください
- **カテゴリ名・URLスラッグ・バッジ色**: `src/lib/categories.ts`
- **記事別OGP画像のデザイン調整**: `src/lib/ogImage.ts`
- **本番ドメイン反映（robots.txt）**: `public/robots.txt` の `Sitemap:` URL を本番ドメイン（`https://minecraft.monaka.dev/sitemap-index.xml`）へ合わせてください
