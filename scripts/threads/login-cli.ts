/**
 * Threads の鍵を作り、画面に出さずに GitHub の Secrets へ登録する。
 *
 *   npm run threads:login
 */
import { execFile, execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { createInterface } from 'node:readline/promises';
import { Writable } from 'node:stream';
import { Threads } from './client';
import { authorizeUrl, codeFrom, longLivedToken } from './login';

const REPO = 'ryonakamura-creator/gto-lab';
const ACCOUNT = 'gtolab_jp';
/** Threads アプリ ID。許可の URL にも出る公開の番号で、秘密ではない。 */
const APP_ID = '1920980189594498';

const gh = (args: string[], input?: string) =>
  execFileSync('gh', [...args, '--repo', REPO], { input, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] });

let muted = false;
const rl = createInterface({
  input: process.stdin, terminal: true,
  output: new Writable({ write(chunk: Buffer, _enc, done) { if (!muted) process.stdout.write(chunk); done(); } }),
});
rl.on('SIGINT', () => { console.log('\n中止しました。何も登録していません。'); process.exit(1); });

async function ask(question: string, hide = false): Promise<string> {
  process.stdout.write(`${question}\n> `);
  muted = hide;
  const answer = (await rl.question('')).trim();
  muted = false;
  if (hide) console.log(answer ? `（${answer.length} 文字を受け取りました。画面には出しません）` : '');
  if (!answer) throw new Error('何も入力されていません');
  return answer;
}

try {
  try {
    gh(['secret', 'list']);
  } catch {
    throw new Error('GitHub につながりません。gh auth status でログインを確かめてください');
  }
  const secret = await ask('1. Threads の app secret を貼って Enter（画面には出ません）', true);

  const state = randomUUID();
  const url = authorizeUrl(APP_ID, state);
  console.log(`\n2. ブラウザで許可の画面を開きます。@${ACCOUNT} になっているのを見て、許可してください\n   開かないときは、この URL を開いてください\n\n${url}\n`);
  if (process.platform === 'win32') execFile('rundll32', ['url.dll,FileProtocolHandler', url], () => {});
  const code = codeFrom(await ask('3. 許可すると GTO Lab が開きます。そのアドレス欄の URL を全部コピーし、貼って Enter（画面には出ません）', true), state);

  const { token, days } = await longLivedToken(APP_ID, secret, code);
  const { username } = await new Threads(token).me();
  if (username !== ACCOUNT) throw new Error(`@${username} の鍵でした。@${ACCOUNT} でログインし直してください。何も登録していません`);

  gh(['secret', 'set', 'THREADS_ACCESS_TOKEN'], token);
  gh(['variable', 'set', 'THREADS_USERNAME', '--body', username]);
  console.log(`\n完了: @${username} の鍵を GitHub に登録しました（あと ${days} 日使えます）。投稿はしていません。`);
} catch (e) {
  console.log(`\n失敗: ${e instanceof Error ? e.message : String(e)}`);
  process.exitCode = 1;
} finally {
  rl.close();
}
