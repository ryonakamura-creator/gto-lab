import { afterEach, describe, expect, it, vi } from 'vitest';
import { Threads } from './client';
import { lengthOf, planNext, problemsOf, type Published } from './plan';
import { PINNED, POSTS } from './posts';
import { run, type Options } from './run';

const at = (s: string) => new Date(`${s}+09:00`);
const out = (n: number, day = '2027-01-01'): Published[] =>
  POSTS.slice(0, n).map((p, i) => ({ id: `id${i}`, text: p.text, timestamp: at(`${day}T20:17:00`).toISOString() }));
const now = at('2027-01-02T20:17:00');

afterEach(() => vi.unstubAllGlobals());

describe('投稿の中身', () => {
  it('14 件とも、決まりを守っている', () => {
    expect(POSTS).toHaveLength(14);
    expect(problemsOf(POSTS)).toEqual([]);
  });
  it('固定ポストも、決まりを守っていて、1 回しか出さない', () => {
    expect(problemsOf([PINNED])).toEqual([]);
    expect(planNext([PINNED], out(3), now)).toMatchObject({ kind: 'post' });
    expect(planNext([PINNED], [{ id: 'p', text: PINNED.text, timestamp: at('2026-12-30T12:00:00').toISOString() }], now).kind).toBe('skip');
  });
  it('間違いを見つける', () => {
    const p = POSTS[0];
    expect(problemsOf([p, p])).toHaveLength(1);
    expect(problemsOf([{ ...p, text: `${p.marker}${'あ'.repeat(500)}` }])[0]).toContain('長すぎます');
    expect(problemsOf([POSTS[1]])[0]).toContain('引用する投稿');
  });
  it('絵文字はバイト数で数える', () => expect(lengthOf('あ😀')).toBe(5));
});

describe('次に出すもの', () => {
  it('何も出していなければ、最初の問題', () => expect(planNext(POSTS, [], now)).toEqual({ kind: 'post', post: POSTS[0] }));
  it('答えは、その問題を引用する', () => expect(planNext(POSTS, out(1), now)).toEqual({ kind: 'post', post: POSTS[1], quoteId: 'id0' }));
  it('関係のない投稿があっても、順番は変わらない', () =>
    expect(planNext(POSTS, [{ id: 'x', text: 'こんにちは', timestamp: now.toISOString() }, { id: 'y', timestamp: now.toISOString() }], now)).toMatchObject({ post: POSTS[0] }));
  it('文の終わりを変えて手で投稿しても、出したと数える', () =>
    expect(planNext(POSTS, [{ ...out(1)[0], text: `${POSTS[0].text}\n\n#ポーカー` }], now)).toMatchObject({ post: POSTS[1] }));
  it('同じ日には 2 件出さない（日付は日本時間）', () => {
    expect(planNext(POSTS, out(1), at('2027-01-01T23:59:00')).kind).toBe('skip');
    expect(planNext(POSTS, out(1), at('2027-01-02T00:01:00')).kind).toBe('post');
  });
  it('全部出したら終わり', () => expect(planNext(POSTS, out(14), now)).toMatchObject({ kind: 'skip' }));
  it('引用する問題が消されていたら、問題から出し直す', () => expect(planNext(POSTS, out(2).slice(1), now)).toMatchObject({ post: POSTS[0] }));
});

const setup = (o: Partial<Options> = {}) => {
  const threads = { me: vi.fn(async () => ({ id: '1', username: 'gtolab' })), published: vi.fn(async () => out(1)), publish: vi.fn(async () => 'new') };
  const lines: string[] = [];
  const image = vi.fn(async () => new Response(null, { headers: { 'content-type': 'image/png' } }));
  vi.stubGlobal('fetch', image);
  const go = () => run({ posts: POSTS, live: false, threads, username: '@GtoLab', imageDir: 'public/social', imageBase: 'https://example.test/social', now, log: (l) => lines.push(l), ...o });
  return { threads, lines, image, go };
};

describe('動かす', () => {
  it('練習モードでは、次に出すものを見せるだけで投稿しない', async () => {
    const t = setup();
    await t.go();
    expect(t.lines.join('\n')).toContain('【第1問の答え】');
    expect(t.threads.publish).not.toHaveBeenCalled();
  });
  it('鍵がなければ、14 件の中身を見せる', async () => {
    const t = setup({ threads: null });
    await t.go();
    expect(t.lines.filter((l) => l.startsWith('---'))).toHaveLength(14);
    await expect(setup({ threads: null, live: true }).go()).rejects.toThrow('THREADS_ACCESS_TOKEN');
  });
  it('本番では 1 件だけ投稿する', async () => {
    const t = setup({ live: true });
    await t.go();
    expect(t.threads.publish).toHaveBeenCalledOnce();
    expect(t.threads.publish).toHaveBeenCalledWith('1', expect.objectContaining({ text: POSTS[1].text, images: [{ url: 'https://example.test/social/a1.png', alt: POSTS[1].alt }], quoteId: 'id0' }));
  });
  it.each(['someone', ''])('アカウント名が違う・未設定（%s）なら止める', async (username) => {
    const t = setup({ live: true, username });
    await expect(t.go()).rejects.toThrow('THREADS_USERNAME');
    expect(t.threads.publish).not.toHaveBeenCalled();
  });
  it('投稿の一覧を読めない・画像を開けないときは投稿しない', async () => {
    const a = setup({ live: true });
    a.threads.published.mockRejectedValue(new Error('だめ'));
    await expect(a.go()).rejects.toThrow('だめ');
    const b = setup({ live: true });
    b.image.mockResolvedValue(new Response(null, { status: 404 }));
    await expect(b.go()).rejects.toThrow('画像を開けません');
    expect(a.threads.publish).not.toHaveBeenCalled();
    expect(b.threads.publish).not.toHaveBeenCalled();
  });
});

describe('Threads との通信', () => {
  const api = (...replies: [number, unknown][]) => {
    const f = vi.fn<(url: string, init: RequestInit) => Promise<Response>>(async () => {
      const [status, body] = replies.shift()!;
      return new Response(JSON.stringify(body), { status });
    });
    vi.stubGlobal('fetch', f);
    return f;
  };
  const client = () => new Threads('secret/key', async () => {});
  const post = { text: '文', images: [{ url: 'https://example.test/a.png', alt: '説明' }], topic: 'ポーカー', quoteId: '9' };

  it('一覧は最後のページまで読む', async () => {
    const f = api([200, { data: [{ id: 'a' }], paging: { cursors: { after: 'c1' } } }], [200, { data: [{ id: 'b' }], paging: { cursors: { after: 'c2' } } }], [200, { data: [] }]);
    expect((await client().published()).map((p) => p.id)).toEqual(['a', 'b']);
    expect(f.mock.calls[1][0]).toContain('after=c1');
  });
  it('画像の準備ができてから公開する', async () => {
    const f = api([200, { id: 'box' }], [200, { status: 'IN_PROGRESS' }], [200, { status: 'FINISHED' }], [200, { id: 'done' }]);
    expect(await client().publish('1', post)).toBe('done');
    const sent = f.mock.calls.map(([u, i]) => [i.method, new URL(u).pathname]);
    expect(sent).toEqual([['POST', '/v1.0/1/threads'], ['GET', '/v1.0/box'], ['GET', '/v1.0/box'], ['POST', '/v1.0/1/threads_publish']]);
    expect(Object.fromEntries(f.mock.calls[0][1].body as URLSearchParams)).toMatchObject({ media_type: 'IMAGE', quote_post_id: '9', topic_tag: 'ポーカー' });
  });
  it('画像が 2 枚以上なら、1 枚ずつ用意してからまとめる', async () => {
    const ok: [number, unknown] = [200, { status: 'FINISHED' }];
    const f = api([200, { id: 'c1' }], [200, { id: 'c2' }], ok, ok, [200, { id: 'box' }], ok, [200, { id: 'done' }]);
    expect(await client().publish('1', { ...post, images: [...post.images, { url: 'https://example.test/b.png', alt: '2 枚目' }], quoteId: undefined })).toBe('done');
    const body = (n: number) => Object.fromEntries(f.mock.calls[n][1].body as URLSearchParams);
    expect(body(1)).toEqual({ media_type: 'IMAGE', image_url: 'https://example.test/b.png', alt_text: '2 枚目', is_carousel_item: 'true', access_token: 'secret/key' });
    expect(body(4)).toEqual({ media_type: 'CAROUSEL', children: 'c1,c2', text: '文', topic_tag: 'ポーカー', access_token: 'secret/key' });
    expect(body(6)).toMatchObject({ creation_id: 'box' });
  });
  it('画像の準備に失敗したら公開しない', async () => {
    const f = api([200, { id: 'box' }], [200, { status: 'ERROR', error_message: 'UNKNOWN' }]);
    await expect(client().publish('1', post)).rejects.toThrow('ERROR UNKNOWN');
    expect(f).toHaveBeenCalledTimes(2);
  });
  it('エラーに鍵を出さない', async () => {
    api([400, { error: { message: 'bad token secret/key secret%2Fkey' } }]);
    const e = await client().me().catch((x: Error) => x) as Error;
    expect(e.message).toContain('400');
    expect(e.message).not.toMatch(/secret(\/|%2F)key/);
  });
});
