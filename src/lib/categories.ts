import type { CategoryMeta } from '@/types/blog';

/**
 * よく使うマイクラカテゴリの定義
 * Notion側のセレクト値と一致させると、見やすい英字URLと専用カラーが適用されます。
 */
export const PRESET_CATEGORIES: CategoryMeta[] = [
  {
    name: 'サバイバル',
    slug: 'survival',
    badgeClass: 'bg-emerald-100 text-emerald-800 border-emerald-200',
    activeClass: 'bg-emerald-600 text-white border-emerald-600',
    description: '統合版サバイバルの攻略メモ、冒険記録、序盤から終盤までの立ち回り記事をまとめています。',
  },
  {
    name: '自動化装置',
    slug: 'automation',
    badgeClass: 'bg-rose-100 text-rose-800 border-rose-200',
    activeClass: 'bg-rose-600 text-white border-rose-600',
    description: 'レッドストーン回路や各種トラップ・自動収穫装置など、統合版で安定動作する装置を解説しています。',
  },
  {
    name: '建築',
    slug: 'building',
    badgeClass: 'bg-amber-100 text-amber-900 border-amber-200',
    activeClass: 'bg-amber-600 text-white border-amber-600',
    description: '拠点・倉庫・街づくりなど、サバイバルでも再現しやすい建築ログと素材メモを掲載しています。',
  },
  {
    name: 'コマンド',
    slug: 'command',
    badgeClass: 'bg-violet-100 text-violet-800 border-violet-200',
    activeClass: 'bg-violet-600 text-white border-violet-600',
    description: '統合版マインクラフトで使える便利コマンドや、コマンドブロックを活用したギミックを紹介しています。',
  },
  {
    name: 'サーバー構築',
    slug: 'server',
    badgeClass: 'bg-sky-100 text-sky-800 border-sky-200',
    activeClass: 'bg-sky-600 text-white border-sky-600',
    description: 'Bedrock Dedicated Server（BDS）やRealms、バックアップ運用などマルチプレイ環境構築の記録です。',
  },
];

const CATEGORY_BY_NAME = new Map<string, CategoryMeta>(
  PRESET_CATEGORIES.map((cat) => [cat.name, cat])
);

const CATEGORY_BY_SLUG = new Map<string, CategoryMeta>(
  PRESET_CATEGORIES.map((cat) => [cat.slug, cat])
);

/**
 * カテゴリ名からURL用の安全なスラッグを生成します。
 * プリセット未登録のカテゴリがNotionで追加されてもそのまま扱えます。
 */
export function getCategorySlug(categoryName: string): string {
  const trimmed = categoryName.trim();
  const preset = CATEGORY_BY_NAME.get(trimmed);
  if (preset) return preset.slug;
  if (!trimmed) return 'uncategorized';
  return trimmed.toLowerCase().replace(/\s+/g, '-');
}

/**
 * カテゴリ名からメタ情報（表示名・スラッグ・色クラス・説明文）を取得します。
 */
export function getCategoryMeta(categoryName: string): CategoryMeta {
  const trimmed = categoryName.trim() || '未分類';
  const preset = CATEGORY_BY_NAME.get(trimmed);
  if (preset) return preset;

  return {
    name: trimmed,
    slug: getCategorySlug(trimmed),
    badgeClass: 'bg-stone-100 text-stone-700 border-stone-200',
    activeClass: 'bg-stone-800 text-white border-stone-800',
    description: `「${trimmed}」カテゴリの記事一覧です。`,
  };
}

/**
 * URLスラッグからプリセットのカテゴリ情報を逆引きします。
 */
export function getPresetCategoryBySlug(slug: string): CategoryMeta | undefined {
  return CATEGORY_BY_SLUG.get(slug);
}
