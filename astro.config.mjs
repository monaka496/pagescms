// @ts-check
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sitemap from '@astrojs/sitemap';
import tailwindcss from '@tailwindcss/vite';
import { defineConfig } from 'astro/config';
import sharp from 'sharp';
import { loadEnv } from 'vite';

const loadedEnv = loadEnv(process.env.NODE_ENV || 'production', process.cwd(), '');
const SITE_URL = (process.env.SITE_URL || loadedEnv.SITE_URL || 'https://minecraft.monaka.dev').replace(/\/+$/, '');
const LASTMOD_FILE = path.resolve(process.cwd(), '.astro', 'sitemap-lastmod.json');

/**
 * Pages CMS（iPad等）から public/images/uploads/ にアップロードされた重めの PNG/JPEG を、
 * ビルド成果物（dist/images/uploads/）内で URL・ファイル名を変えずに最大幅1200pxへ自動最適化する統合フック。
 * @returns {import('astro').AstroIntegration}
 */
function optimizeUploadedImages() {
  /** @param {string} dirPath @returns {string[]} */
  function walkFiles(dirPath) {
    /** @type {string[]} */
    const files = [];
    for (const entry of readdirSync(dirPath, { withFileTypes: true })) {
      const fullPath = path.join(dirPath, entry.name);
      if (entry.isDirectory()) {
        files.push(...walkFiles(fullPath));
      } else if (/\.(png|jpe?g|webp)$/i.test(entry.name)) {
        files.push(fullPath);
      }
    }
    return files;
  }

  return {
    name: 'optimize-uploaded-images',
    hooks: {
      'astro:build:done': async ({ dir }) => {
        const uploadsDistDir = path.join(fileURLToPath(dir), 'images', 'uploads');
        if (!existsSync(uploadsDistDir)) return;

        const files = walkFiles(uploadsDistDir);
        if (files.length === 0) return;

        let optimizedCount = 0;
        let savedBytes = 0;

        for (const filePath of files) {
          try {
            const beforeSize = statSync(filePath).size;
            const inputBuffer = readFileSync(filePath);
            const meta = await sharp(inputBuffer).metadata();
            const ext = path.extname(filePath).toLowerCase();

            // すでに十分小さい WebP（横幅1200px以下かつ300KB未満）は再圧縮スキップ
            if (ext === '.webp' && (meta.width ?? 0) <= 1200 && beforeSize < 300 * 1024) {
              continue;
            }

            let pipeline = sharp(inputBuffer)
              .rotate()
              .resize({ width: 1200, withoutEnlargement: true });

            if (ext === '.png') {
              pipeline = pipeline.png({ compressionLevel: 9, palette: true, quality: 85 });
            } else if (ext === '.jpg' || ext === '.jpeg') {
              pipeline = pipeline.jpeg({ quality: 82, mozjpeg: true });
            } else if (ext === '.webp') {
              pipeline = pipeline.webp({ quality: 80, effort: 4 });
            } else {
              continue;
            }

            const outputBuffer = await pipeline.toBuffer();
            if (outputBuffer.length < beforeSize) {
              writeFileSync(filePath, outputBuffer);
              optimizedCount += 1;
              savedBytes += beforeSize - outputBuffer.length;
            }
          } catch (error) {
            console.warn(`[optimize-uploads] 最適化をスキップしました (${path.basename(filePath)}):`, error);
          }
        }

        if (optimizedCount > 0) {
          console.log(
            `[optimize-uploads] ${optimizedCount}枚のアップロード画像を最適化しました（-${(savedBytes / 1024).toFixed(1)} KB削減）`
          );
        }
      },
    },
  };
}

/** @type {Record<string, string> | null} */
let cachedLastmodMap = null;

/**
 * ビルド中に記事データから書き出されたページ別 lastmod マップを読み込みます。
 * @returns {Record<string, string>}
 */
function loadSitemapLastmodMap() {
  if (cachedLastmodMap) return cachedLastmodMap;
  try {
    if (existsSync(LASTMOD_FILE)) {
      cachedLastmodMap = JSON.parse(readFileSync(LASTMOD_FILE, 'utf-8'));
      return cachedLastmodMap ?? {};
    }
  } catch (error) {
    console.warn('[sitemap] sitemap-lastmod.json の読み込みに失敗しました:', error);
  }
  cachedLastmodMap = {};
  return cachedLastmodMap;
}

// Cloudflare Pages 向けの静的サイト生成（SSG）構成
export default defineConfig({
  site: SITE_URL,
  output: 'static',
  integrations: [
    optimizeUploadedImages(),
    sitemap({
      // 404・検索・送信完了ページや非HTMLエンドポイント（.md / .txt / .png / .xml）をサイトマップから除外
      filter: (page) =>
        !page.endsWith('/404/') &&
        !page.endsWith('/404.html') &&
        !page.endsWith('/search/') &&
        !page.endsWith('/search') &&
        !page.endsWith('/contact/thanks/') &&
        !page.endsWith('/contact/thanks') &&
        !page.endsWith('.md') &&
        !page.endsWith('.txt') &&
        !page.endsWith('.png') &&
        !page.endsWith('.xml'),
      serialize(item) {
        const lastmodMap = loadSitemapLastmodMap();
        try {
          const pathname = new URL(item.url).pathname;
          const matched = lastmodMap[pathname] ?? lastmodMap[pathname.replace(/\/$/, '')];
          item.lastmod = matched || new Date().toISOString();
        } catch {
          item.lastmod = new Date().toISOString();
        }
        return item;
      },
    }),
  ],
  vite: {
    plugins: [tailwindcss()],
  },
});
