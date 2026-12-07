import type { Article } from '@saffron/plugin-api';
import { expect, it } from 'vitest';
import { buildPostItems, TELEGRAM_TEXT_LIMIT } from './format.js';

const article = (body: string): Article => ({
  path: 'posts/a.md',
  title: '发布标题',
  body,
  meta: {},
});
const localResolve = (_path: string, ref: string) =>
  ref.startsWith('https:') ? null : 'posts/' + ref;

it('renders formatted text and keeps pure image blocks in order', () => {
  const items = buildPostItems(
    article('Hello **world** [site](https://example.com).\n\n![cover](cover.png)\n\n- one\n- two'),
    localResolve,
  );
  expect(items.map((item) => item.kind)).toEqual(['message', 'media', 'message']);
  const first = items[0];
  if (first.kind !== 'message') throw new Error('expected message');
  expect(first.html).toContain('<strong>发布标题</strong>');
  expect(first.html).toContain('<strong>world</strong>');
  expect(first.html).toContain('<a href="https://example.com">site</a>');
  const media = items[1];
  if (media.kind !== 'media') throw new Error('expected media');
  expect(media.source).toEqual({ type: 'file', path: 'posts/cover.png' });
  expect(media.caption).toBe('cover');
  const last = items[2];
  if (last.kind !== 'message') throw new Error('expected message');
  expect(last.html).toContain('• one\n• two');
});

it('collects inline and reference images without dropping text', () => {
  const items = buildPostItems(
    article('before ![inline](in.png) after\n\n![ref]\n\n[ref]: https://example.com/ref.png'),
    localResolve,
  );
  expect(items.filter((item) => item.kind === 'media')).toHaveLength(2);
  const first = items[0];
  if (first.kind !== 'message') throw new Error('expected message');
  expect(first.plain).toContain('before [图片：inline] after');
  expect(items[1]).toMatchObject({
    kind: 'media',
    source: { type: 'file', path: 'posts/in.png' },
  });
  expect(items[2]).toMatchObject({
    kind: 'media',
    source: { type: 'url', url: 'https://example.com/ref.png' },
  });
});

it('resolves reference links in rendered HTML', () => {
  const items = buildPostItems(
    article('read [the reference][ref]\n\n[ref]: https://example.com/reference'),
    localResolve,
  );
  const first = items[0];
  if (first.kind !== 'message') throw new Error('expected message');
  expect(first.html).toContain('<a href="https://example.com/reference">the reference</a>');
});

it('splits oversized plain fallback into Telegram-sized valid messages', () => {
  const items = buildPostItems(article(('&'.repeat(3900) + '\n\n') + 'x'.repeat(3900)), localResolve);
  const messages = items.filter((item) => item.kind === 'message');
  expect(messages.length).toBeGreaterThan(2);
  for (const item of messages) {
    if (item.kind !== 'message') continue;
    expect(item.html.length).toBeLessThanOrEqual(TELEGRAM_TEXT_LIMIT);
    expect(item.html).not.toContain('</strong>\n\n&amp;');
  }
});
