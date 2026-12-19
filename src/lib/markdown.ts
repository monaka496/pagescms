import GithubSlugger from 'github-slugger';
import rehypeShiki from '@shikijs/rehype';
import rehypeStringify from 'rehype-stringify';
import remarkGfm from 'remark-gfm';
import remarkParse from 'remark-parse';
import remarkRehype from 'remark-rehype';
import { unified } from 'unified';
import type { EmbedItem, TocItem } from '@/types/blog';

export interface RenderMarkdownOptions {
  /** フロントマター embeds で登録された生HTML・スクリプト一覧 */
  embeds?: EmbedItem[];
}

interface HastNode {
  type: string;
  tagName?: string;
  value?: string;
  properties?: Record<string, unknown>;
  children?: HastNode[];
}

/**
 * Notion のコードブロック言語名を Shiki で扱える言語名へ正規化します。
 */
const LANGUAGE_ALIAS_MAP: Record<string, string> = {
  'plain text': 'text',
  plaintext: 'text',
  plain: 'text',
  txt: 'text',
  mcfunction: 'mcfunction',
  minecraft: 'mcfunction',
  command: 'mcfunction',
  commands: 'mcfunction',
  shell: 'bash',
  sh: 'bash',
  dos: 'batch',
  ps1: 'powershell',
};

/**
 * コードブロック上部に表示する見やすい言語ラベル
 */
const LANGUAGE_LABEL_MAP: Record<string, string> = {
  mcfunction: 'Minecraft コマンド',
  text: 'TEXT',
  bash: 'Bash / Shell',
  powershell: 'PowerShell',
  properties: 'server.properties',
  json: 'JSON',
  yaml: 'YAML',
  javascript: 'JavaScript',
  typescript: 'TypeScript',
  html: 'HTML',
  css: 'CSS',
};

/**
 * Plain Text 指定でもマイクラコマンド（/fill, /execute, /gamerule など）を自動判定する正規表現
 */
const MINECRAFT_COMMAND_PATTERN =
  /^\s*\/?(fill|execute|give|gamerule|tp|teleport|summon|time|weather|scoreboard|setblock|clone|effect|enchant|kill|tickingarea|tag|title|tellraw|structure|locate|gamemode|difficulty|say|clear|xp|experience|spawnpoint|setworldspawn|playsound|particle|replaceitem|camera|damage|inputpermission|fog|ride)\b/i;

/**
 * Markdown 内のコードフェンス言語名を正規化します（例: ```plain text -> ```text）
 */
function normalizeCodeFences(markdown: string): string {
  return markdown.replace(/^([ \t]*`{3,})([^\r\n]*)$/gm, (_match, fence: string, rawLang: string) => {
    const trimmed = rawLang.trim();
    if (!trimmed) return fence;
    const lowered = trimmed.toLowerCase();
    const mapped = LANGUAGE_ALIAS_MAP[lowered] ?? trimmed.split(/\s+/)[0];
    return `${fence}${mapped}`;
  });
}

/**
 * HAST ノード配下のテキストを再帰的に抽出します。
 */
function extractText(node: HastNode): string {
  if (node.type === 'text' && typeof node.value === 'string') {
    return node.value;
  }
  if (!Array.isArray(node.children)) return '';
  return node.children.map(extractText).join('');
}

/**
 * HAST ツリーを走査して h2 / h3 に一意な ID を付与し、目次（TOC）配列を構築します。
 * 合わせて外部リンク・画像遅延読み込み（loading="lazy" / decoding="async" / alt）・テーブル横スクロールラッパーを適用します。
 */
function rehypeEnhanceContent(toc: TocItem[]) {
  const slugger = new GithubSlugger();

  function walk(node: HastNode): void {
    if (!Array.isArray(node.children)) return;

    for (let i = 0; i < node.children.length; i++) {
      const child = node.children[i];

      if (child.type === 'element') {
        // h2 / h3 の目次抽出 & アンカーID付与
        if (child.tagName === 'h2' || child.tagName === 'h3') {
          const text = extractText(child).trim();
          if (text) {
            const generated = slugger.slug(text) || `section-${toc.length + 1}`;
            child.properties = { ...(child.properties ?? {}), id: generated };
            toc.push({
              depth: child.tagName === 'h2' ? 2 : 3,
              text,
              slug: generated,
            });
          }
        }

        // 外部リンクは新しいタブで開く
        if (child.tagName === 'a') {
          const href = child.properties?.href;
          if (typeof href === 'string' && /^https?:\/\//i.test(href)) {
            child.properties = {
              ...(child.properties ?? {}),
              target: '_blank',
              rel: 'noopener noreferrer',
            };
          }
        }

        // すべての画像に loading="lazy", decoding="async", alt 属性を確実に付与
        if (child.tagName === 'img') {
          const existingAlt =
            typeof child.properties?.alt === 'string' ? child.properties.alt.trim() : '';
          child.properties = {
            ...(child.properties ?? {}),
            alt: existingAlt,
            loading: 'lazy',
            decoding: 'async',
          };
        }

        // テーブルをスマホ横スクロール対応のラッパーで囲む
        if (child.tagName === 'table') {
          node.children[i] = {
            type: 'element',
            tagName: 'div',
            properties: { className: ['table-wrapper'] },
            children: [child],
          };
          continue;
        }
      }

      walk(child);
    }
  }

  return () => (tree: HastNode) => {
    walk(tree);
  };
}

/**
 * Shiki 実行前に <pre><code class="language-xxx"> から言語名を順番に収集します。
 * Plain Text でも中身がマイクラコマンドなら自動で `mcfunction` ラベル扱いとします。
 */
function rehypeCaptureCodeLanguage(codeLangs: string[]) {
  return () => {
    function walk(node: HastNode): void {
      if (!Array.isArray(node.children)) return;
      for (const child of node.children) {
        if (child.type === 'element' && child.tagName === 'pre') {
          const codeNode = child.children?.find(
            (c) => c.type === 'element' && c.tagName === 'code'
          );
          const classNames = codeNode?.properties?.className;
          let lang = 'text';
          if (Array.isArray(classNames)) {
            const langClass = classNames.find(
              (cls) => typeof cls === 'string' && cls.startsWith('language-')
            );
            if (typeof langClass === 'string') {
              lang = langClass.replace(/^language-/, '');
            }
          }

          if (lang === 'text' && codeNode) {
            const codeText = extractText(codeNode).trim();
            const firstNonEmptyLine = codeText
              .split(/\r?\n/)
              .map((line) => line.trim())
              .find((line) => line.length > 0 && !line.startsWith('#'));
            if (
              firstNonEmptyLine &&
              (firstNonEmptyLine.startsWith('/') ||
                MINECRAFT_COMMAND_PATTERN.test(firstNonEmptyLine))
            ) {
              lang = 'mcfunction';
            }
          }

          codeLangs.push(lang);
        }
        walk(child);
      }
    }

    return (tree: HastNode) => {
      walk(tree);
    };
  };
}

/**
 * Shiki 実行後の <pre> をコピーボタン付きヘッダーを備えたラッパーで囲みます。
 */
function rehypeWrapCodeBlocks(codeLangs: string[]) {
  return () => {
    let index = 0;

    function walk(node: HastNode): void {
      if (!Array.isArray(node.children)) return;

      for (let i = 0; i < node.children.length; i++) {
        const child = node.children[i];
        if (child.type === 'element' && child.tagName === 'pre') {
          const rawLang = codeLangs[index++] ?? 'text';
          const isMinecraftCommand = rawLang.toLowerCase() === 'mcfunction';
          const label = LANGUAGE_LABEL_MAP[rawLang.toLowerCase()] ?? rawLang.toUpperCase();

          const wrapper: HastNode = {
            type: 'element',
            tagName: 'div',
            properties: {
              className: [
                'code-block-wrapper',
                'not-prose',
                ...(isMinecraftCommand ? ['is-mc-command'] : []),
              ],
            },
            children: [
              {
                type: 'element',
                tagName: 'div',
                properties: { className: ['code-block-header'] },
                children: [
                  {
                    type: 'element',
                    tagName: 'span',
                    properties: { className: ['code-block-lang'] },
                    children: [{ type: 'text', value: label }],
                  },
                  {
                    type: 'element',
                    tagName: 'button',
                    properties: {
                      type: 'button',
                      className: ['copy-code-btn'],
                      'data-copy-code': 'true',
                      'aria-label': 'コードをクリップボードにコピー',
                    },
                    children: [
                      {
                        type: 'element',
                        tagName: 'span',
                        properties: { className: ['copy-code-label'] },
                        children: [{ type: 'text', value: 'コピー' }],
                      },
                    ],
                  },
                ],
              },
              child,
            ],
          };

          node.children[i] = wrapper;
          continue;
        }

        walk(child);
      }
    }

    return (tree: HastNode) => {
      walk(tree);
    };
  };
}

/**
 * HTML 属性値用の最小エスケープを行います。
 */
function escapeHtmlAttr(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

/**
 * Pages CMS の rich-text エディタが付与しがちなバックスラッシュエスケープを解除します。
 */
function unescapeMarkdownValue(value: string): string {
  return value.replace(/\\([_*~`[\]()#+\-.!?&=:/])/g, '$1').trim();
}

/**
 * はてなブログカード用ショートコードの属性文字列から url / title を抽出します。
 * rich-text による自動リンク化（[https://...](https://...) や <https://...>）やスマートクォートにも対応します。
 */
function parseBlogcardAttributes(rawAttrs: string): { url: string; title?: string } {
  const cleaned = rawAttrs
    .replace(/\\?\[[^\r\n\]]*\\?\]\((https?:\/\/[^)\s]+)\)/gi, '$1')
    .replace(/<(https?:\/\/[^>\s]+)>/gi, '$1');

  const attrs: Record<string, string> = {};
  const attrRegex =
    /\b(url|title)\s*=\s*(?:"([^"]*)"|'([^']*)'|“([^”]*)”|‘([^’]*)’|([^\s"'“”‘’]+))/gi;

  let match: RegExpExecArray | null;
  while ((match = attrRegex.exec(cleaned)) !== null) {
    const key = match[1].toLowerCase();
    const rawVal = match[2] ?? match[3] ?? match[4] ?? match[5] ?? match[6] ?? '';
    attrs[key] = unescapeMarkdownValue(rawVal);
  }

  return {
    url: attrs.url ?? '',
    title: attrs.title,
  };
}

/**
 * はてなブログカードの iframe HTML を生成します。
 */
function buildHatenaBlogcardHtml(url: string, title?: string): string {
  const encodedUrl = encodeURIComponent(url);
  const safeTitle = escapeHtmlAttr((title && title.trim()) || url);
  return `<div class="hatenablogcard-wrapper"><iframe class="hatenablogcard" style="width:100%;height:155px;max-width:680px;" title="${safeTitle}" src="https://hatenablog-parts.com/embed?url=${encodedUrl}" width="300" height="150" frameborder="0" scrolling="no"></iframe></div>`;
}

const CODE_SEGMENT_REGEX =
  /(?:^|\r?\n)[ \t]*(`{3,}|~{3,})[^\r\n]*\r?\n[\s\S]*?(?:\r?\n[ \t]*\1[ \t]*(?=\r?\n|$)|$)|`[^`\r\n]+`/g;
const BLOGCARD_SHORTCODE_REGEX =
  /\\?\[blogcard\s+((?:\\?\[[^\r\n\]]*\\?\]\([^)\r\n]+\)|\\(?!\])|[^\r\n\]\\])+?)\\?\]/gi;
const EMBED_SHORTCODE_REGEX = /\\?\[embed:\s*([^\r\n\]\s]+?)\s*\\?\]/gi;

/**
 * コードブロック・インラインコードを保護しつつ、本文中のショートコードを
 * 一時プレースホルダーへ置換し、展開対象の生HTMLリストを返します。
 * プレースホルダー経由にすることで、embeds 内の空行やインデントが Markdown として誤解釈されるのを防ぎます。
 */
function extractShortcodeBlocks(
  markdown: string,
  embeds: EmbedItem[]
): { processedMarkdown: string; rawBlocks: string[] } {
  const embedMap = new Map<string, string>();
  for (const item of embeds) {
    const key = item.key.trim();
    if (key && item.html.trim()) {
      embedMap.set(key, item.html.trim());
    }
  }

  const rawBlocks: string[] = [];
  const pushRawBlock = (html: string): string => {
    const index = rawBlocks.length;
    rawBlocks.push(html);
    return `\n\n<!--__MYCRA_EMBED_${index}__-->\n\n`;
  };

  const replaceInProse = (text: string): string => {
    // 1. はてなブログカードショートコード: [blogcard url="..." title="..."]
    let replaced = text.replace(BLOGCARD_SHORTCODE_REGEX, (fullMatch, rawAttrs: string) => {
      const { url, title } = parseBlogcardAttributes(rawAttrs);
      if (!/^https?:\/\//i.test(url)) {
        return fullMatch;
      }
      return pushRawBlock(buildHatenaBlogcardHtml(url, title));
    });

    // 2. 埋め込みHTML・広告ショートコード: [embed:key]
    replaced = replaced.replace(EMBED_SHORTCODE_REGEX, (fullMatch, rawKey: string) => {
      const key = unescapeMarkdownValue(rawKey);
      const html = embedMap.get(key);
      if (!html) {
        if (embedMap.size > 0) {
          console.warn(`[markdown] embeds に一致するキーが見つかりません: [embed:${key}]`);
        }
        return fullMatch;
      }
      return pushRawBlock(`<div class="custom-embed">\n${html}\n</div>`);
    });

    return replaced;
  };

  let result = '';
  let lastIndex = 0;
  CODE_SEGMENT_REGEX.lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = CODE_SEGMENT_REGEX.exec(markdown)) !== null) {
    if (match.index > lastIndex) {
      result += replaceInProse(markdown.slice(lastIndex, match.index));
    }
    // コードブロック／インラインコード内は一切変換せずそのまま保持
    result += match[0];
    lastIndex = match.index + match[0].length;
  }

  if (lastIndex < markdown.length) {
    result += replaceInProse(markdown.slice(lastIndex));
  }

  return { processedMarkdown: result, rawBlocks };
}

/**
 * Markdown 文字列を HTML と目次（TOC）、読了目安時間へ変換します。
 */
export async function renderMarkdown(
  markdown: string,
  options: RenderMarkdownOptions = {}
): Promise<{
  html: string;
  toc: TocItem[];
  readingTimeMinutes: number;
}> {
  const normalized = normalizeCodeFences(markdown || '');
  const { processedMarkdown, rawBlocks } = extractShortcodeBlocks(normalized, options.embeds ?? []);
  const toc: TocItem[] = [];
  const codeLangs: string[] = [];

  const file = await unified()
    .use(remarkParse)
    .use(remarkGfm)
    // 記事本文内の既存 <iframe> / <script> 等の生HTMLを保持するため allowDangerousHtml を有効化
    .use(remarkRehype, { allowDangerousHtml: true })
    .use(rehypeCaptureCodeLanguage(codeLangs))
    .use(rehypeShiki, {
      theme: 'github-dark',
      fallbackLanguage: 'text',
    })
    .use(rehypeWrapCodeBlocks(codeLangs))
    .use(rehypeEnhanceContent(toc))
    .use(rehypeStringify, { allowDangerousHtml: true })
    .process(processedMarkdown);

  // プレースホルダーを対応する生HTML（ブログカード / embeds）へ復元
  let html = String(file);
  if (rawBlocks.length > 0) {
    html = html.replace(
      /(?:<p>\s*)?<!--__MYCRA_EMBED_(\d+)__-->(?:\s*<\/p>)?/g,
      (_match, idxStr: string) => rawBlocks[Number(idxStr)] ?? ''
    );
  }

  // 日本語記事の読了目安（約500文字/分・コードブロックや埋め込みプレースホルダーは除外）
  const plainTextLength = processedMarkdown
    .replace(/```[\s\S]*?```/g, '')
    .replace(/<!--__MYCRA_EMBED_\d+__-->/g, '')
    .replace(/\s+/g, '').length;
  const readingTimeMinutes = Math.max(1, Math.ceil(plainTextLength / 500));

  return {
    html,
    toc,
    readingTimeMinutes,
  };
}
