/**
 * X に、ポーカーの問題を 1 件投稿する（.github/workflows/x.yml から 1 日 1 回）。
 *
 *   npm run x            練習モード。投稿せずに、中身と次に出すものを見せる
 *   npm run x -- --live  本番。X_LIVE=on のときだけ投稿する
 *   --first を付けると、まだ 1 件も出していないときに、最初の投稿から始める
 */
import { appendFileSync } from 'node:fs';
import { X } from './client';
import { POSTS } from './posts';
import { run } from './run';

const { X_API_KEY: apiKey, X_API_SECRET: apiSecret, X_ACCESS_TOKEN: token, X_ACCESS_SECRET: tokenSecret, X_USERNAME: username = '', X_LIVE, GITHUB_STEP_SUMMARY: summary } = process.env;
const live = process.argv.includes('--live');
const log = (line: string) => {
  console.log(line);
  if (summary) appendFileSync(summary, `${line.replaceAll('\n', '  \n')}\n\n`);
};

try {
  if (live && X_LIVE !== 'on') throw new Error('本番の投稿は止めてあります（X_LIVE を on にすると動きます）');
  await run({
    posts: POSTS, live, first: process.argv.includes('--first'), username, log, now: new Date(), imageDir: 'scripts/x/images',
    x: apiKey && apiSecret && token && tokenSecret ? new X({ apiKey, apiSecret, token, tokenSecret }) : null,
  });
} catch (e) {
  log(`失敗: ${e instanceof Error ? e.message : String(e)}`);
  process.exitCode = 1;
}
