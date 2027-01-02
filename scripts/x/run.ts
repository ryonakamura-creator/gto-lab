import { existsSync, readFileSync, statSync } from 'node:fs';
import { dayOf } from '../threads/plan';
import type { X } from './client';
import { planNext, problemsOf, weightOf, type Published } from './plan';
import type { Post } from './posts';

const MAX_IMAGE = 5 * 1024 * 1024;
/** 残りがこの数以下になったら、補充を知らせる */
const LOW_STOCK = 5;

export interface Options {
  posts: Post[];
  /** true のときだけ、本当に投稿する */
  live: boolean;
  /** まだ 1 件も出していないときに、最初の投稿から始める */
  first: boolean;
  /** 鍵がないとき（手元で中身だけ見るとき）は null */
  x: Pick<X, 'me' | 'recent' | 'upload' | 'describe' | 'post'> | null;
  /** 投稿してよいアカウント名。違うアカウントの鍵なら止める */
  username: string;
  imageDir: string;
  now: Date;
  log: (line: string) => void;
}

const show = (p: Post, i: number) => `【${i + 1} 件目】画像: ${p.image.split('/').at(-1)} ／ ${weightOf(p.text)} / 280\n${p.text}\n`;

/** 最近の投稿の反応。公開されている数字だけを出す。 */
const report = (recent: Published[]) => ['最近の投稿（表示・いいね・返信・リポスト）', ...recent.slice(0, 10).map((r) => {
  const m = r.public_metrics;
  return `${dayOf(new Date(r.created_at))} ${m ? `${m.impression_count ?? '?'}・${m.like_count}・${m.reply_count}・${m.retweet_count}` : '?'} ${r.text.replace(/\s+/g, ' ').slice(0, 32)}`;
})].join('\n');

export async function run(o: Options): Promise<void> {
  const problems = [...problemsOf(o.posts), ...o.posts.map((p) => `${o.imageDir}/${p.image}`).filter((f) => !existsSync(f) || statSync(f).size > MAX_IMAGE).map((f) => `画像がないか、5MB を超えています（${f}）`)];
  if (problems.length) throw new Error(`投稿の中身に問題があります\n${problems.join('\n')}`);
  o.log(o.live ? '本番: 投稿します' : '練習モード: 投稿はしません');

  if (!o.x) {
    if (o.live) throw new Error('X の鍵がそろっていません');
    o.log(`鍵がないので、用意した ${o.posts.length} 件の中身だけを見せます\n`);
    o.posts.forEach((p, i) => o.log(show(p, i)));
    return;
  }

  const me = await o.x.me();
  if (!o.username || me.username.toLowerCase() !== o.username.replace(/^@/, '').toLowerCase()) {
    throw new Error(`鍵のアカウント（@${me.username}）が、X_USERNAME と違います。別のアカウントに投稿しないように止めました`);
  }
  const recent = await o.x.recent(me.id);
  if (recent.length) o.log(report(recent));
  const plan = planNext(o.posts, recent, o.now, o.first);
  if (plan.kind === 'skip') return o.log(`投稿しません: ${plan.reason}`);
  const post = o.posts[plan.index], left = o.posts.length - plan.index - 1;
  o.log(`@${me.username} に出す、次の投稿\n${show(post, plan.index)}`);
  o.log(left <= LOW_STOCK ? `::warning::投稿の残りは、あと ${left} 件です。補充してください` : `この後の残り: ${left} 件`);
  if (!o.live) return o.log('練習モードなので、ここで終わります');

  const media = await o.x.upload(readFileSync(`${o.imageDir}/${post.image}`));
  // 画像の説明が付けられなくても、投稿は止めない
  try { await o.x.describe(media, post.alt); } catch (e) { o.log(`::warning::画像の説明を付けられませんでした: ${(e as Error).message}`); }
  o.log(`投稿しました（https://x.com/${me.username}/status/${await o.x.post(post.text, media)}）`);
}
