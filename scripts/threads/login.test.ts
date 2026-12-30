import { afterEach, describe, expect, it, vi } from 'vitest';
import { authorizeUrl, codeFrom, longLivedToken, REDIRECT } from './login';

afterEach(() => vi.unstubAllGlobals());
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

describe('許可の URL', () => {
  it('必要な項目がそろっている', () => {
    const q = new URL(authorizeUrl('123', 'st')).searchParams;
    expect(Object.fromEntries(q)).toEqual({
      client_id: '123', redirect_uri: REDIRECT, scope: 'threads_basic,threads_content_publish', response_type: 'code', state: 'st',
    });
  });
  it('戻ってきた URL から、後ろの #_ を除いてコードを取り出す', () =>
    expect(codeFrom(` ${REDIRECT}?code=abc&state=st#_ `, 'st')).toBe('abc'));
  it.each([
    ['abc', 'URL を読めません'],
    [REDIRECT, 'code がありません'],
    [`${REDIRECT}?error=access_denied`, 'キャンセル'],
    [`${REDIRECT}?code=abc&state=other`, '今回の許可'],
  ])('%s は受け付けない', (url, why) => expect(() => codeFrom(url, 'st')).toThrow(why));
});

describe('鍵の交換', () => {
  it('短い鍵を受け取り、60 日の鍵に替える', async () => {
    const fetch = vi.fn<(url: string, init: { method: string; body: URLSearchParams }) => Promise<Response>>().mockResolvedValueOnce(reply({ access_token: 'short' })).mockResolvedValueOnce(reply({ access_token: 'long', expires_in: 5183944 }));
    vi.stubGlobal('fetch', fetch);
    expect(await longLivedToken('123', 'sec', 'abc')).toEqual({ token: 'long', days: 59 });
    const [first, second] = fetch.mock.calls;
    expect(first[0]).toBe('https://graph.threads.com/oauth/access_token');
    expect(first[1].method).toBe('POST');
    expect(Object.fromEntries(first[1].body)).toEqual({
      client_id: '123', client_secret: 'sec', code: 'abc', grant_type: 'authorization_code', redirect_uri: REDIRECT,
    });
    expect(second[0]).toBe('https://graph.threads.com/access_token?grant_type=th_exchange_token&client_secret=sec&access_token=short');
  });
  it('失敗しても、秘密の値を出さない', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(reply({ access_token: 'SHORT' })).mockResolvedValueOnce(reply({ error_message: 'bad SECRET SHORT CODE' }, 400)));
    const e = await longLivedToken('123', 'SECRET', 'CODE').catch((x: Error) => x);
    expect((e as Error).message).toContain('400');
    expect((e as Error).message).not.toMatch(/SECRET|SHORT|CODE/);
  });
});
