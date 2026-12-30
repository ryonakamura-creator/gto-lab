import { existsSync, statSync } from 'node:fs';
import type { Threads } from './client';
import { imagesOf, lengthOf, planNext, problemsOf, TOPIC } from './plan';
import type { Post } from './posts';

const MAX_IMAGE = 8 * 1024 * 1024;

export interface Options {
  posts: Post[];
  /** true のときだけ、本当に投稿する */
  live: boolean;
  /** 鍵がないとき（手元で中身だけ見るとき）は null */
  threads: Pick<Threads, 'me' | 'published' | 'publish'> | null;
  /** 投稿してよいアカウント名。違うアカウントの鍵なら止める */
  username: string;
  imageDir: string;
  imageBase: string;
  now: Date;
  log: (line: string) => void;
}

const show = (p: Post) => `画像: ${imagesOf(p).map((i) => i.image).join('、')} ／ トピック: ${TOPIC}${p.quotes ? ` ／ 引用: ${p.quotes}` : ''} ／ ${lengthOf(p.text)} 文字\n${p.text}\n`;

export async function run(o: Options): Promise<void> {
  const problems = [
    ...problemsOf(o.posts),
    ...o.posts.flatMap(imagesOf).filter(({ image }) => !existsSync(`${o.imageDir}/${image}`) || statSync(`${o.imageDir}/${image}`).size > MAX_IMAGE)
      .map(({ image }) => `画像がないか、8MB を超えています（${image}）`),
  ];
  if (problems.length) throw new Error(`投稿の中身に問題があります\n${problems.join('\n')}`);
  o.log(o.live ? '本番: 投稿します' : '練習モード: 投稿はしません');

  if (!o.threads) {
    if (o.live) throw new Error('THREADS_ACCESS_TOKEN がありません');
    o.log(`鍵がないので、用意した ${o.posts.length} 件の中身だけを見せます\n`);
    o.posts.forEach((p, i) => o.log(`--- ${i + 1} 日目 ---\n${show(p)}`));
    return;
  }

  const me = await o.threads.me();
  if (!o.username || me.username.toLowerCase() !== o.username.replace(/^@/, '').toLowerCase()) {
    throw new Error(`鍵のアカウント（@${me.username}）が、THREADS_USERNAME と違います。別のアカウントに投稿しないように止めました`);
  }
  const plan = planNext(o.posts, await o.threads.published(), o.now);
  if (plan.kind === 'skip') return o.log(`投稿しません: ${plan.reason}`);
  o.log(`@${me.username} に出す、次の投稿\n${show(plan.post)}`);

  // Threads は画像を URL から取りに来るので、先に開けるか確かめる（サイトの公開前だと失敗する）
  const images = imagesOf(plan.post).map(({ image, alt }) => ({ url: `${o.imageBase}/${image}`, alt }));
  for (const { url } of images) {
    const res = await fetch(url, { method: 'HEAD', signal: AbortSignal.timeout(30_000) });
    if (!res.ok || !res.headers.get('content-type')?.startsWith('image/')) throw new Error(`画像を開けません（${res.status}）: ${url}`);
  }
  if (!o.live) return o.log('練習モードなので、ここで終わります。画像も開けました');

  const id = await o.threads.publish(me.id, { text: plan.post.text, images, topic: TOPIC, quoteId: plan.quoteId });
  o.log(`投稿しました（${id}）`);
}
