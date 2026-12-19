import { defineCollection } from 'astro:content';
import { glob } from 'astro/loaders';
import { z } from 'astro/zod';

/**
 * Date オブジェクトまたは YYYY-MM-DD 文字列を安全に YYYY-MM-DD へ正規化します。
 */
const dateStringSchema = z
  .union([z.string(), z.date()])
  .transform((value) => {
    if (value instanceof Date) {
      return Number.isNaN(value.getTime()) ? '' : value.toISOString().slice(0, 10);
    }
    return value.trim().slice(0, 10);
  });

const optionalDateStringSchema = z
  .union([z.string(), z.date()])
  .nullable()
  .optional()
  .transform((value) => {
    if (!value) return undefined;
    if (value instanceof Date) {
      return Number.isNaN(value.getTime()) ? undefined : value.toISOString().slice(0, 10);
    }
    const trimmed = value.trim().slice(0, 10);
    return trimmed || undefined;
  });

const blog = defineCollection({
  loader: glob({ pattern: '**/*.md', base: './src/content/blog' }),
  schema: z.object({
    /** 記事タイトル */
    title: z.string().min(1),
    /** URLスラッグ（未指定時はファイル名から補完） */
    slug: z
      .string()
      .nullable()
      .optional()
      .transform((v) => (v ? v.trim() : '')),
    /** 公開日 (YYYY-MM-DD) */
    pubDate: dateStringSchema,
    /** 最終更新日 (YYYY-MM-DD / 任意) */
    updatedDate: optionalDateStringSchema,
    /** カテゴリ */
    category: z
      .string()
      .nullable()
      .optional()
      .transform((v) => (v && v.trim() ? v.trim() : 'サバイバル')),
    /** タグ一覧 */
    tags: z
      .array(z.string())
      .nullable()
      .optional()
      .transform((list) => (list ?? []).map((t) => t.trim()).filter(Boolean)),
    /** 概要・メタディスクリプション */
    description: z
      .string()
      .nullable()
      .optional()
      .transform((v) => (v ?? '').trim()),
    /** 下書きフラグ（true の記事は公開一覧から除外） */
    draft: z
      .boolean()
      .nullable()
      .optional()
      .transform((v) => Boolean(v)),
    /** アイキャッチ画像パス（任意） */
    image: z
      .string()
      .nullable()
      .optional()
      .transform((v) => (v && v.trim() ? v.trim() : null)),
    /** 本文内ショートコード [embed:key] で呼び出す生HTML・スクリプト一覧（任意） */
    embeds: z
      .array(
        z.object({
          key: z.string().trim().min(1),
          html: z.string().nullable().optional().transform((v) => v ?? ''),
        })
      )
      .nullable()
      .optional()
      .transform((list) =>
        (list ?? [])
          .map((item) => ({
            key: item.key.trim(),
            html: item.html ?? '',
          }))
          .filter((item) => item.key.length > 0 && item.html.trim().length > 0)
      ),
  }),
});

export const collections = { blog };
