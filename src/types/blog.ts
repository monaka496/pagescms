/**
 * 記事フロントマター embeds で登録する生HTML・スクリプト埋め込み項目
 */
export interface EmbedItem {
  /** 本文から [embed:key] で呼び出す識別子（例: ad1） */
  key: string;
  /** エスケープせずそのまま展開する生HTML・scriptコード */
  html: string;
}

/**
 * 記事の目次（TOC）項目
 */
export interface TocItem {
  /** 見出しレベル（h2 または h3） */
  depth: 2 | 3;
  /** 見出しテキスト */
  text: string;
  /** ページ内リンク用のアンカーID */
  slug: string;
}

/**
 * カテゴリの表示情報・スタイル定義
 */
export interface CategoryMeta {
  /** Notion上のカテゴリ表示名（例: サバイバル） */
  name: string;
  /** URL用のスラッグ（例: survival） */
  slug: string;
  /** バッジ表示用のTailwindクラス */
  badgeClass: string;
  /** ナビゲーション選択中スタイル用のTailwindクラス */
  activeClass: string;
  /** カテゴリ一覧ページ用の説明文 */
  description: string;
}

/**
 * ブログ記事の基本情報（一覧表示用）
 */
export interface BlogPost {
  /** NotionページID（モック時は任意のID） */
  id: string;
  /** 記事タイトル（Notion: Title） */
  title: string;
  /** URL用スラッグ（Notion: Slug） */
  slug: string;
  /** 公開フラグ（Notion: Published） */
  published: boolean;
  /** 公開日 YYYY-MM-DD（Notion: Date） */
  date: string;
  /** 最終更新日時 ISO8601（Notion: Updated / last_edited_time） */
  updatedAt: string;
  /** カテゴリ名（Notion: Category） */
  category: string;
  /** カテゴリURL用スラッグ */
  categorySlug: string;
  /** タグ一覧（Notion: Tags） */
  tags: string[];
  /** 記事要約・OGP用説明文（Notion: Description） */
  description: string;
  /** Notionページのカバー／アイキャッチ画像（未設定時は null） */
  coverImage: string | null;
  /** 記事本文内で最初に見つかった画像パス（ローカル保存済み /images/notion/... または外部URL。未検出時は null） */
  firstImage: string | null;
  /** 優先順位（coverImage -> firstImage -> /og/[slug].png）で決定されたカード・OGP用画像パス */
  thumbnail: string;
  /** 本文内ショートコード [embed:key] で展開する生HTML・スクリプト一覧 */
  embeds: EmbedItem[];
}

/**
 * 記事詳細データ（本文Markdown・変換済みHTML・目次付き）
 */
export interface BlogPostDetail extends BlogPost {
  /** ローカル画像パスへ置換済みの純粋なMarkdown本文（AIO .md エンドポイント用） */
  markdown: string;
  /** 変換済みHTML本文 */
  html: string;
  /** 見出しから自動生成した目次一覧 */
  toc: TocItem[];
  /** 読了目安時間（分） */
  readingTimeMinutes: number;
}
