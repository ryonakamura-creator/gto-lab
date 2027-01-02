import { afterEach, describe, expect, it, vi } from 'vitest';
import { categoryOf, evaluate } from '../../src/engine/evaluator';
import { parseCards } from '../../src/engine/cards';
import { X, authorization } from './client';
import { keyOf, planNext, problemsOf, weightOf, type Published } from './plan';
import { APP_URL, POSTS, QUESTIONS, answerOf } from './posts';
import { run, type Options } from './run';

const at = (s: string) => new Date(`${s}+09:00`);
const now = at('2027-01-20T20:03:00');
/** X が返す形（改行はそのまま、& は書き換わり、URL は短くなる） */
const asX = (text: string) => `${text.replaceAll('&', '&amp;').replace(/https:\/\/\S+/g, 'https://t.co/abc')} https://t.co/pic`;
const out = (i: number, day = '2027-01-19'): Published => ({ id: `id${i}`, text: asX(POSTS[i].text), created_at: at(`${day}T20:03:00`).toISOString() });

afterEach(() => vi.unstubAllGlobals());

describe('投稿の中身', () => {
  it('29 件とも、決まりを守っている', () => {
    expect(POSTS).toHaveLength(29);
    expect(problemsOf(POSTS)).toEqual([]);
  });
  it('答えは、計算で一番得な手と同じで、次の投稿に入っている', () => {
    QUESTIONS.forEach((q, i) => {
      const loss = q.options.map((o) => o.loss);
      expect(loss[q.best]).toBe(0);
      expect(Math.min(...loss.filter((_, k) => k !== q.best))).toBeGreaterThanOrEqual(0.2);
      const n = POSTS.findIndex((p) => p.image === `x${i + 1}.jpg`);
      expect(POSTS[n + 1].text).toContain(answerOf(q));
      expect(answerOf(q)).not.toMatch(/NaN|undefined|null|−|-\d/);
    });
  });
  it('文に書いた役は、本当にできている', () => {
    for (const q of QUESTIONS.filter((x) => x.board)) {
      const text = POSTS.find((p) => p.image === `x${QUESTIONS.indexOf(q) + 1}.jpg`)!.text;
      const made = categoryOf(evaluate([...parseCards(q.hand), ...parseCards(q.board)]));
      expect(made).toBe(text.includes('ストレート') ? 4 : text.includes('フラッシュが外れて') ? 0 : 1);
    }
  });
  it('リンクは、週に 1 回のアプリの紹介だけに入れる（料金が約 13 倍になるため）', () => {
    expect(POSTS.map((p, i) => (p.text.includes(APP_URL) ? i : -1)).filter((i) => i >= 0)).toEqual([7, 14, 21, 28]);
  });
  it('間違いを見つける', () => {
    const p = POSTS[0];
    expect(problemsOf([p, p])[0]).toContain('同じ');
    expect(problemsOf([{ ...p, text: 'あ'.repeat(141) }])[0]).toContain('長すぎます');
    expect(problemsOf([{ ...p, text: '@someone こんにちは' }])[0]).toContain('呼びかけ');
  });
  it('文字数は X の数え方（日本語は 2、URL は 23）', () => expect(weightOf(`あa♠ ${APP_URL}`)).toBe(2 + 1 + 2 + 1 + 23));
});

describe('次に出すもの', () => {
  it('一番先まで進んでいる投稿の、次を出す', () => {
    expect(planNext(POSTS, [out(3), out(2, '2027-01-18')], now, false)).toEqual({ kind: 'post', index: 4 });
    expect(planNext(POSTS, [out(7)], now, false)).toEqual({ kind: 'post', index: 8 });
  });
  it('手で予約して出した「1週間分」も、出したと数える', () => {
    const byHand = '【今日の1問】\nAKが外れて、まだ役なし。ターンで相手はチェック。\n\nA チェック\nB 3.6bbベット\n\n昨日の答え：B コール\n必要な勝率は約21%。J7でも約39%あります。\n\n#ポーカー https://t.co/x';
    expect(planNext(POSTS, [{ id: 'h', text: byHand, created_at: at('2027-01-19T20:00:00').toISOString() }], now, false)).toEqual({ kind: 'post', index: 2 });
  });
  it('同じ日には 2 件出さない（日付は日本時間）', () => {
    expect(planNext(POSTS, [out(0, '2027-01-20')], now, false).kind).toBe('skip');
    expect(planNext(POSTS, [out(0, '2027-01-20')], at('2027-01-21T00:01:00'), false).kind).toBe('post');
  });
  it('1 つも見つからないときは、人が選ぶまで始めない', () => {
    const other = [{ id: 'o', text: 'こんにちは', created_at: now.toISOString() }];
    expect(planNext(POSTS, other, now, false).kind).toBe('skip');
    expect(planNext(POSTS, other, now, true)).toEqual({ kind: 'post', index: 0 });
  });
  it('もう始まっていれば、「最初の1件」を選んでも最初には戻らない', () => expect(planNext(POSTS, [out(5)], now, true)).toEqual({ kind: 'post', index: 6 }));
  it('全部出したら終わり', () => expect(planNext(POSTS, [out(28)], now, false)).toMatchObject({ kind: 'skip' }));
  it('目印は、全部の投稿で違う', () => expect(new Set(POSTS.map((p) => keyOf(p.text))).size).toBe(POSTS.length));
});

const setup = (o: Partial<Options> = {}) => {
  const x = { me: vi.fn(async () => ({ id: '1', username: 'GtoLab' })), recent: vi.fn(async () => [out(0)]), upload: vi.fn(async () => 'm1'), describe: vi.fn(async () => {}), post: vi.fn(async () => 'new') };
  const lines: string[] = [];
  const go = () => run({ posts: POSTS, live: false, first: false, x, username: '@gtolab', imageDir: 'scripts/x/images', now, log: (l) => lines.push(l), ...o });
  return { x, lines, go };
};

describe('動かす', () => {
  it('練習モードでは、投稿しない', async () => {
    const t = setup();
    await t.go();
    expect(t.lines.join('\n')).toContain('練習モードなので');
    expect(t.x.upload).not.toHaveBeenCalled();
    expect(t.x.post).not.toHaveBeenCalled();
  });
  it('本番では、画像と説明をつけて 1 件だけ投稿する', async () => {
    const t = setup({ live: true });
    await t.go();
    expect(t.x.describe).toHaveBeenCalledWith('m1', POSTS[1].alt);
    expect(t.x.post.mock.calls).toEqual([[POSTS[1].text, 'm1']]);
  });
  it('画像の説明に失敗しても、投稿は出す', async () => {
    const t = setup({ live: true });
    t.x.describe.mockRejectedValueOnce(new Error('だめ'));
    await t.go();
    expect(t.x.post).toHaveBeenCalledOnce();
  });
  it('違うアカウントの鍵や、鍵がない本番では、何も投稿しない', async () => {
    const t = setup({ live: true, username: 'someone' });
    await expect(t.go()).rejects.toThrow('X_USERNAME と違います');
    expect(t.x.post).not.toHaveBeenCalled();
    await expect(setup({ live: true, x: null }).go()).rejects.toThrow('鍵がそろっていません');
  });
  it('残りが少なくなったら知らせる', async () => {
    const t = setup();
    t.x.recent.mockResolvedValueOnce([out(23)]);
    await t.go();
    expect(t.lines.join('\n')).toContain('あと 4 件です。補充');
  });
});

describe('X の API', () => {
  // X の公式の説明にある署名の例（公開されている見本の値で、本物の鍵ではない）
  const sample = {
    apiKey: 'xvz1evFS4wEEPTGEFPHBog', // gitleaks:allow
    apiSecret: 'kAcSOqF21Fu85e7zjz7ZN2U4ZRhfV3WpwPAoE3Z7kBw', // gitleaks:allow
    token: '370773112-GmHxMAgYyLbNEtIKZeRNFsMKPR9EyMZeS9weJAEb', // gitleaks:allow
    tokenSecret: 'LswwdoUaIvS8ltyTt5jkRh4J50vUPVVHtR2YPi5kE', // gitleaks:allow
  };
  it('署名が、公式の例と同じになる', () => {
    const url = `https://api.twitter.com/1/statuses/update.json?include_entities=true&status=${encodeURIComponent('Hello Ladies + Gentlemen, a signed OAuth request!')}`;
    expect(authorization('POST', url, sample, 'kYjzVBB8Y0ZFabxSWbWovY3uYSQ2pTgmZeNu2VS4cg', 1318622958)).toContain(`oauth_signature="${encodeURIComponent('tnnArxj06cWHq44gCs1OSKk/jLY=')}"`);
  });
  it('失敗したとき、エラーに鍵を出さない', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(`bad ${sample.token} ${sample.apiSecret}`, { status: 401 })));
    const e = await new X(sample).me().catch((x: Error) => x) as Error;
    expect(e.message).toContain('401');
    expect(e.message).not.toMatch(new RegExp(`${sample.token}|${sample.apiSecret}`));
  });
  it('一覧を読めなかったときは、「0 件」とみなさない', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ errors: [{}] })));
    await expect(new X(sample).recent('1')).rejects.toThrow('読めませんでした');
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ meta: { result_count: 0 } })));
    expect(await new X(sample).recent('1')).toEqual([]);
  });
});
