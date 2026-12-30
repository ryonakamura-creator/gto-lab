/**
 * Threads に、ポーカーの問題か答えを 1 件投稿する（.github/workflows/threads.yml から 1 日 1 回）。
 *
 *   npm run threads            練習モード。投稿せずに、中身と次に出すものを見せる
 *   npm run threads -- --live  本番。THREADS_LIVE=on のときだけ投稿する
 *   --pin を付けると、問題の代わりに、プロフィールに固定する投稿を扱う（1 回だけ出す）
 */
import { appendFileSync } from 'node:fs';
import { Threads } from './client';
import { PINNED, POSTS } from './posts';
import { run } from './run';

const { THREADS_ACCESS_TOKEN: token, THREADS_USERNAME: username = '', THREADS_LIVE, GITHUB_STEP_SUMMARY: summary } = process.env;
const live = process.argv.includes('--live');
const log = (line: string) => {
  console.log(line);
  if (summary) appendFileSync(summary, `${line.replaceAll('\n', '  \n')}\n\n`);
};

try {
  if (live && THREADS_LIVE !== 'on') throw new Error('本番の投稿は止めてあります（THREADS_LIVE を on にすると動きます）');
  await run({
    posts: process.argv.includes('--pin') ? [PINNED] : POSTS, live, username, log, now: new Date(),
    threads: token ? new Threads(token) : null,
    imageDir: 'public/social',
    imageBase: 'https://ryonakamura-creator.github.io/gto-lab/social',
  });
} catch (e) {
  log(`失敗: ${e instanceof Error ? e.message : String(e)}`);
  process.exitCode = 1;
}
