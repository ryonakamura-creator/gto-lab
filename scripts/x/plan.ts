import { dayOf } from '../threads/plan';
import type { Post } from './posts';

/** X から読んだ、自分の投稿 */
export interface Published { id: string; text: string; created_at: string; public_metrics?: { impression_count?: number; like_count: number; reply_count: number; retweet_count: number } }
export type Plan = { kind: 'post'; index: number } | { kind: 'skip'; reason: string };

/** 同じ投稿かを見分ける目印。X は URL を短くし、& などを書き換えて返すので、そこに影響されない始まりの部分だけを使う。 */
export const keyOf = (text: string) => text.replaceAll('&amp;', '&').replaceAll('&lt;', '<').replaceAll('&gt;', '>').split('https://')[0].replace(/\s/g, '').slice(0, 30);

/**
 * 次に出す投稿を決める。どこまで出したかは保存せず、X にある自分の投稿を見る。
 * 一番先まで進んでいる投稿の次を出すので、手で出した分や、失敗した日があっても、重ならずに続く。
 */
export function planNext(posts: Post[], recent: Published[], now: Date, first: boolean): Plan {
  const keys = posts.map((p) => keyOf(p.text));
  const done = recent.map((r) => ({ at: keys.indexOf(keyOf(r.text)), day: dayOf(new Date(r.created_at)) })).filter((d) => d.at >= 0);
  if (done.some((d) => d.day === dayOf(now))) return { kind: 'skip', reason: '今日はもう投稿しています' };
  // 最近の投稿に 1 つもないときは、読めていないだけかもしれない。最初から出し直さないように、人が「最初の1件」を選んだときだけ始める
  if (!done.length) return first ? { kind: 'post', index: 0 } : { kind: 'skip', reason: '最近の投稿に、用意した投稿が見つかりません。始めるときは「最初の1件」を選んでください' };
  const index = Math.max(...done.map((d) => d.at)) + 1;
  return index < posts.length ? { kind: 'post', index } : { kind: 'skip', reason: '用意した投稿は、全部出し終わりました' };
}

/** X の数え方での文字数（日本語や絵文字は 2、URL は 23）。上限は 280 */
export const weightOf = (text: string) => {
  const urls = text.match(/https:\/\/\S+/g) ?? [];
  const rest = text.replace(/https:\/\/\S+/g, '');
  return urls.length * 23 + [...rest].reduce((n, c) => {
    const p = c.codePointAt(0)!;
    return n + (p <= 4351 || (p >= 8192 && p <= 8205) || (p >= 8208 && p <= 8223) || (p >= 8242 && p <= 8247) ? 1 : 2);
  }, 0);
};

export function problemsOf(posts: Post[]): string[] {
  const keys = posts.map((p) => keyOf(p.text));
  return posts.flatMap((p, i) => [
    ...(weightOf(p.text) > 280 ? [`${i + 1} 件目: 文が長すぎます（${weightOf(p.text)} / 280）`] : []),
    ...(keys.indexOf(keys[i]) !== i ? [`${i + 1} 件目: 文の始まりが、ほかの投稿と同じです`] : []),
    ...(!p.alt || p.alt.length > 1000 ? [`${i + 1} 件目: 画像の説明がないか、長すぎます`] : []),
    ...(/(^|\s)@\w/.test(p.text) ? [`${i + 1} 件目: 人への呼びかけ（@）は入れられません`] : []),
  ]);
}
