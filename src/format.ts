import { parse } from '@saffron/markdown';
import type { Article } from '@saffron/plugin-api';

export const TELEGRAM_TEXT_LIMIT = 4000;
export const TELEGRAM_CAPTION_LIMIT = 1000;

export type MediaSource =
  | { type: 'url'; url: string }
  | { type: 'file'; path: string };

export interface TextPostItem {
  kind: 'message';
  html: string;
  plain: string;
}

export interface MediaPostItem {
  kind: 'media';
  source: MediaSource;
  caption?: string;
}

export type PostItem = TextPostItem | MediaPostItem;

type Resolve = (articlePath: string, ref: string) => string | null;

interface RenderState {
  articlePath: string;
  resolve: Resolve;
  definitions: Map<string, string>;
}

export function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;');
}

function escapeAttribute(value: string): string {
  return escapeHtml(value).replaceAll('"', '&quot;');
}

function decodeEntities(value: string): string {
  return value
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&quot;', '"')
    .replaceAll('&#39;', "'")
    .replaceAll('&amp;', '&');
}

export function plainFromHtml(html: string): string {
  return decodeEntities(html.replace(/<[^>]*>/g, ''));
}

function walk(node: any, visit: (node: any) => void) {
  visit(node);
  for (const child of node.children ?? []) walk(child, visit);
}

function definitionMap(root: any): Map<string, string> {
  const definitions = new Map<string, string>();
  walk(root, (node) => {
    if (
      node.type === 'definition' &&
      !definitions.has(node.identifier.toUpperCase())
    )
      definitions.set(node.identifier.toUpperCase(), node.url);
  });
  return definitions;
}

function imageUrl(node: any, definitions: Map<string, string>): string | null {
  if (node?.type === 'image') return typeof node.url === 'string' ? node.url : null;
  if (node?.type === 'imageReference')
    return definitions.get(String(node.identifier ?? '').toUpperCase()) ?? null;
  return null;
}

function truncateCaption(value: string): string | undefined {
  const caption = value.trim();
  if (!caption) return undefined;
  return Array.from(caption).slice(0, TELEGRAM_CAPTION_LIMIT).join('');
}

function mediaFromImage(
  node: any,
  state: RenderState,
): MediaPostItem | null {
  const url = imageUrl(node, state.definitions);
  if (!url) return null;
  const caption = truncateCaption(String(node.alt ?? ''));
  if (/^https?:\/\//i.test(url))
    return { kind: 'media', source: { type: 'url', url }, ...(caption ? { caption } : {}) };
  const path = state.resolve(state.articlePath, url);
  if (!path) return null;
  return { kind: 'media', source: { type: 'file', path }, ...(caption ? { caption } : {}) };
}

function isImageNode(node: any): boolean {
  return node?.type === 'image' || node?.type === 'imageReference';
}

function renderInlineChildren(
  children: any[],
  state: RenderState,
  media: MediaPostItem[],
): string {
  return children.map((child) => renderInline(child, state, media)).join('');
}

function renderInline(
  node: any,
  state: RenderState,
  media: MediaPostItem[],
): string {
  switch (node?.type) {
    case 'text':
      return escapeHtml(node.value ?? '');
    case 'strong':
      return `<strong>${renderInlineChildren(node.children ?? [], state, media)}</strong>`;
    case 'emphasis':
      return `<em>${renderInlineChildren(node.children ?? [], state, media)}</em>`;
    case 'delete':
      return `<s>${renderInlineChildren(node.children ?? [], state, media)}</s>`;
    case 'inlineCode':
      return `<code>${escapeHtml(node.value ?? '')}</code>`;
    case 'break':
      return '\n';
    case 'link': {
      const label = renderInlineChildren(node.children ?? [], state, media);
      return /^https?:\/\//i.test(node.url ?? '')
        ? `<a href="${escapeAttribute(node.url)}">${label}</a>`
        : label;
    }
    case 'linkReference': {
      const label = renderInlineChildren(node.children ?? [], state, media);
      const url = state.definitions.get(String(node.identifier ?? '').toUpperCase());
      return url && /^https?:\/\//i.test(url)
        ? `<a href="${escapeAttribute(url)}">${label}</a>`
        : label;
    }
    case 'image':
    case 'imageReference': {
      const item = mediaFromImage(node, state);
      if (item) media.push(item);
      const alt = String(node.alt ?? '').trim();
      return escapeHtml(alt ? `[图片：${alt}]` : '[图片]');
    }
    default:
      return renderInlineChildren(node?.children ?? [], state, media);
  }
}

function plainInlineChildren(children: any[], state: RenderState): string {
  return children.map((child) => plainInline(child, state)).join('');
}

function plainInline(node: any, state: RenderState): string {
  switch (node?.type) {
    case 'text':
    case 'inlineCode':
    case 'code':
      return node.value ?? '';
    case 'break':
      return '\n';
    case 'image':
    case 'imageReference': {
      const alt = String(node.alt ?? '').trim();
      return alt ? `[图片：${alt}]` : '[图片]';
    }
    default:
      return plainInlineChildren(node?.children ?? [], state);
  }
}

function renderList(
  node: any,
  state: RenderState,
  media: MediaPostItem[],
  depth = 0,
): string {
  const lines: string[] = [];
  const start = typeof node.start === 'number' ? node.start : 1;
  for (const [index, item] of (node.children ?? []).entries()) {
    const marker = node.ordered ? `${start + index}.` : '•';
    const indent = '  '.repeat(depth);
    const parts: string[] = [];
    for (const child of item.children ?? []) {
      if (child.type === 'list') {
        const nested = renderList(child, state, media, depth + 1);
        if (nested) parts.push(nested);
      } else {
        const rendered = renderBlock(child, state, media);
        if (rendered.html.trim()) parts.push(rendered.html.trim());
      }
    }
    const first = parts.shift() ?? '';
    lines.push(`${indent}${marker} ${first}`.trimEnd());
    for (const part of parts) lines.push(part);
  }
  return lines.join('\n');
}

function renderTable(node: any, state: RenderState): string {
  const rows = (node.children ?? []).map((row: any) =>
    (row.children ?? [])
      .map((cell: any) => plainInlineChildren(cell.children ?? [], state).trim())
      .join(' | '),
  );
  return `<pre><code>${escapeHtml(rows.join('\n'))}</code></pre>`;
}

function renderBlock(
  node: any,
  state: RenderState,
  media: MediaPostItem[],
): { html: string; plain: string } {
  let html = '';
  switch (node?.type) {
    case 'heading':
      html = `<strong>${renderInlineChildren(node.children ?? [], state, media)}</strong>`;
      break;
    case 'paragraph':
      html = renderInlineChildren(node.children ?? [], state, media);
      break;
    case 'blockquote': {
      const content = (node.children ?? [])
        .map((child: any) => renderBlock(child, state, media).html.trim())
        .filter(Boolean)
        .join('\n');
      html = `<blockquote>${content}</blockquote>`;
      break;
    }
    case 'code':
      html = `<pre><code>${escapeHtml(node.value ?? '')}</code></pre>`;
      break;
    case 'list':
      html = renderList(node, state, media);
      break;
    case 'thematicBreak':
      html = '———';
      break;
    case 'table':
      html = renderTable(node, state);
      break;
    case 'html':
      html = `<pre><code>${escapeHtml(node.value ?? '')}</code></pre>`;
      break;
    default:
      html = (node?.children ?? [])
        .map((child: any) => renderBlock(child, state, media).html)
        .filter(Boolean)
        .join('\n');
  }
  return { html, plain: plainFromHtml(html) };
}

function isPureMediaParagraph(node: any): boolean {
  if (node?.type !== 'paragraph') return false;
  const meaningful = (node.children ?? []).filter(
    (child: any) =>
      !(child.type === 'text' && String(child.value ?? '').trim() === ''),
  );
  return meaningful.length > 0 && meaningful.every(isImageNode);
}

function splitPlain(text: string): string[] {
  const chunks: string[] = [];
  let rest = text.trim();
  const plainChunkLimit = Math.floor(TELEGRAM_TEXT_LIMIT / 5);
  while (rest.length > plainChunkLimit) {
    let cut = rest.lastIndexOf('\n', plainChunkLimit);
    if (cut < plainChunkLimit / 2)
      cut = rest.lastIndexOf(' ', plainChunkLimit);
    if (cut < plainChunkLimit / 2) cut = plainChunkLimit;
    chunks.push(rest.slice(0, cut).trimEnd());
    rest = rest.slice(cut).trimStart();
  }
  if (rest) chunks.push(rest);
  return chunks;
}

export function buildPostItems(article: Article, resolve: Resolve): PostItem[] {
  const root = parse(article.body);
  const state: RenderState = {
    articlePath: article.path,
    resolve,
    definitions: definitionMap(root),
  };
  const events: PostItem[] = [
    {
      kind: 'message',
      html: `<strong>${escapeHtml(article.title)}</strong>`,
      plain: article.title,
    },
  ];

  for (const node of root.children ?? []) {
    if (isPureMediaParagraph(node)) {
      for (const child of (node as any).children.filter(isImageNode)) {
        const media = mediaFromImage(child, state);
        if (media) events.push(media);
      }
      continue;
    }
    const inlineMedia: MediaPostItem[] = [];
    const rendered = renderBlock(node, state, inlineMedia);
    if (rendered.html.trim())
      events.push({ kind: 'message', html: rendered.html, plain: rendered.plain });
    events.push(...inlineMedia);
  }

  const items: PostItem[] = [];
  let text = '';
  let plain = '';
  const flush = () => {
    if (!text.trim()) return;
    items.push({ kind: 'message', html: text, plain });
    text = '';
    plain = '';
  };
  const append = (htmlBlock: string, plainBlock: string) => {
    if (htmlBlock.length > TELEGRAM_TEXT_LIMIT) {
      flush();
      for (const chunk of splitPlain(plainBlock)) {
        items.push({
          kind: 'message',
          html: escapeHtml(chunk),
          plain: chunk,
        });
      }
      return;
    }
    const addition = text ? `\n\n${htmlBlock}` : htmlBlock;
    if ((text + addition).length > TELEGRAM_TEXT_LIMIT) {
      flush();
      text = htmlBlock;
      plain = plainBlock;
    } else {
      text += addition;
      plain = plain ? `${plain}\n\n${plainBlock}` : plainBlock;
    }
  };

  for (const event of events) {
    if (event.kind === 'media') {
      flush();
      items.push(event);
    } else append(event.html, event.plain);
  }
  flush();
  return items;
}
