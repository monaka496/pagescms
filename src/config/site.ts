/**
 * サイト全体の設定を一元管理するファイル
 * タイトル・説明文・URL・OGP・SNSアカウント・SSGform・解析IDを変更する場合はここを編集してください。
 */
const rawSiteUrl =
  (typeof import.meta !== 'undefined' && import.meta.env?.SITE) ||
  process.env.SITE_URL ||
  'https://minecraft.monaka.dev';

const rawXAccount =
  (typeof import.meta !== 'undefined' && import.meta.env?.PUBLIC_X_ACCOUNT) ||
  process.env.PUBLIC_X_ACCOUNT ||
  '';

const rawAnalyticsId =
  (typeof import.meta !== 'undefined' && import.meta.env?.PUBLIC_GA_ID) ||
  process.env.PUBLIC_GA_ID ||
  'G-64JCRDKSXD';

const rawAdsenseClientId =
  (typeof import.meta !== 'undefined' && import.meta.env?.PUBLIC_ADSENSE_CLIENT_ID) ||
  process.env.PUBLIC_ADSENSE_CLIENT_ID ||
  'ca-pub-6783574511450629';

const rawSsgformEndpoint =
  (typeof import.meta !== 'undefined' && import.meta.env?.PUBLIC_SSGFORM_ENDPOINT) ||
  process.env.PUBLIC_SSGFORM_ENDPOINT ||
  'https://ssgform.com/s/YyIdmuZQlhVm';

export const SITE_CONFIG = {
  /** サイト名 */
  title: 'もなクラ!!',
  /** サイトのサブタイトル・タグライン */
  tagline: 'マイクラ統合版サバイバル・自動化装置・建築・コマンドの備忘録ブログ',
  /** サイト全体のデフォルト説明文（meta description / OGP / llms.txt / RSS 共通） */
  description:
    'マインクラフト統合版（Bedrock Edition）を中心に、サバイバル攻略・自動化装置・建築ログ・便利コマンド・サーバー構築の記録をまとめた個人ブログ「もなクラ!!」です。',
  /** 公開サイトのベースURL（末尾スラッシュなし） */
  siteUrl: rawSiteUrl.replace(/\/+$/, ''),
  /** トップ・固定ページ等で使うデフォルトOGP画像パス */
  ogImage: '/images/og-default.png',
  /** ファビコンのパス */
  favicon: '/favicon.svg',
  /** 運営者・著者名（About / 記事下プロフィール / JSON-LD BlogPosting.author 用） */
  author: 'もなか',
  /** 運営者プロフィール画像パス */
  authorAvatar: '/images/cat_img.png',
  /** X（旧Twitter）アカウント（例: '@monaka496'。未設定時は twitter:site を出力しない） */
  xAccount: rawXAccount.trim(),
  /** Google Analytics 4 測定ID */
  analyticsId: rawAnalyticsId.trim(),
  /** Google AdSense クライアントID */
  adsenseClientId: rawAdsenseClientId.trim(),
  /** お問い合わせフォーム（SSGform）の送信先エンドポイントURL */
  ssgformEndpoint: rawSsgformEndpoint.trim(),
  /** Aboutページ等で紹介するSNSリンク（ご自身のプロフィールURLに合わせて編集してください） */
  snsLinks: {
    x: 'https://x.com/monaka496',
    mastodon: 'https://mastodon.social/@monaka496',
    bluesky: 'https://bsky.app/profile/monaka496.bsky.social',
  },
  /** サイト言語 */
  lang: 'ja',
} as const;

export type SiteConfig = typeof SITE_CONFIG;
