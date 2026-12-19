export { SITE_CONFIG, type SiteConfig } from '@/config/site';

/**
 * YYYY-MM-DD または ISO8601 形式の日付文字列を日本語表記（例: 2026年12月15日）に変換します。
 */
export function formatJapaneseDate(dateStr: string): string {
  if (!dateStr) return '日付未設定';
  const match = dateStr.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!match) return dateStr;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  return `${year}年${month}月${day}日`;
}

/**
 * 日付文字列から YYYY-MM-DD 部分を取り出します。
 */
export function toDateOnly(dateStr: string): string {
  if (!dateStr) return '';
  const match = dateStr.match(/^(\d{4}-\d{2}-\d{2})/);
  return match ? match[1] : dateStr;
}
