import type { Post } from './posts';

export const imagesOf = (p: Post) => [{ image: p.image, alt: p.alt }, ...(p.more ?? [])];

/** Threads から読んだ、自分の投稿 */
export interface Published { id: string; text?: string; timestamp: string }

export type Plan =
  | { kind: 'post'; post: Post; quoteId?: string }
  | { kind: 'skip'; reason: string };

/** 日本時間の日付 */
export const dayOf = (d: Date) => new Date(d.getTime() + 9 * 3600_000).toISOString().slice(0, 10);

const find = (published: Published[], marker: string) => published.find((p) => p.text?.trimStart().startsWith(marker));

/**
 * 次に出す投稿を決める。
 *
 * 「どこまで出したか」はどこにも保存せず、Threads にある自分の投稿を見て決める。
 * 失敗した日があっても飛ばさずに続きから出せて、手で投稿した分も「出した」と数えられる。
 */
export function planNext(posts: Post[], published: Published[], now: Date): Plan {
  const done = posts.map((p) => find(published, p.marker));
  const today = dayOf(now);
  if (done.some((d) => d && dayOf(new Date(d.timestamp)) === today)) return { kind: 'skip', reason: '今日はもう投稿しています' };
  const i = done.findIndex((d) => !d);
  if (i < 0) return { kind: 'skip', reason: '用意した投稿は、全部出し終わりました' };
  const post = posts[i]!;
  if (!post.quotes) return { kind: 'post', post };
  const quoted = find(published, post.quotes);
  if (!quoted) return { kind: 'skip', reason: `引用する投稿（${post.quotes}）が見つかりません` };
  return { kind: 'post', post, quoteId: quoted.id };
}

export const TOPIC = 'ポーカー';
const MAX_TEXT = 500;
const MAX_ALT = 1000;

/** Threads の数え方に合わせた文字数（絵文字は UTF-8 のバイト数で数えられる） */
export const lengthOf = (s: string) =>
  [...s].reduce((n, c) => n + (/\p{Extended_Pictographic}/u.test(c) ? new TextEncoder().encode(c).length : 1), 0);

/** 投稿の中身の間違いを探す。問題がなければ空。 */
export function problemsOf(posts: Post[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const p of posts) {
    if (!p.text.startsWith(p.marker)) out.push(`${p.marker} 文が目印で始まっていません`);
    if (seen.has(p.marker)) out.push(`${p.marker} 目印が重なっています`);
    if (p.quotes && !seen.has(p.quotes)) out.push(`${p.marker} 引用する投稿が、前にありません`);
    if (lengthOf(p.text) > MAX_TEXT) out.push(`${p.marker} 文が長すぎます（${lengthOf(p.text)} / ${MAX_TEXT}）`);
    if (imagesOf(p).some((i) => !i.alt || i.alt.length > MAX_ALT)) out.push(`${p.marker} 画像の説明がないか、長すぎます`);
    seen.add(p.marker);
  }
  return out;
}
