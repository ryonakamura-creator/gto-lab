import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { deleteAccount, fetchStats, getToken, health, login, setSessionExpiredHandler, setToken } from './client';

const ok = () => new Response(JSON.stringify({ ok: true, rails: '8', ruby: '3' }), { headers: { 'content-type': 'application/json' } });
const badGateway = () => new Response('<html>502</html>', { status: 502, headers: { 'content-type': 'text/html' } });

describe('health', () => {
  const fetchMock = vi.fn<typeof fetch>();
  beforeEach(() => {
    vi.useFakeTimers();
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('公開版: 起動中の 502 や通信失敗のあとでも、起動すればつながる', async () => {
    fetchMock.mockResolvedValueOnce(badGateway()).mockRejectedValueOnce(new TypeError('Failed to fetch')).mockResolvedValueOnce(ok());
    const p = health(true);
    await vi.advanceTimersByTimeAsync(6000);
    expect(await p).toMatchObject({ ok: true });
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('公開版: 起動しないままなら 120 秒以内にあきらめる', async () => {
    fetchMock.mockImplementation(async () => badGateway());
    const p = health(true);
    await vi.advanceTimersByTimeAsync(120_000);
    expect(await p).toBeNull();
    const calls = fetchMock.mock.calls.length;
    await vi.advanceTimersByTimeAsync(60_000);
    expect(fetchMock).toHaveBeenCalledTimes(calls);
  });

  it('公開版: 応答が返らないときも 120 秒で打ち切る', async () => {
    fetchMock.mockImplementation((_url, init) => new Promise((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
    }));
    const p = health(true);
    await vi.advanceTimersByTimeAsync(120_000);
    expect(await p).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('開発時: 1 回だけ確認する', async () => {
    fetchMock.mockResolvedValue(badGateway());
    expect(await health(false)).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe('ログインの期限切れ', () => {
  const fetchMock = vi.fn<typeof fetch>();
  const expired = vi.fn();
  const reply = (status: number) => new Response(JSON.stringify({ error: 'エラー' }), { status });
  beforeEach(() => {
    const store = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => store.set(k, v),
      removeItem: (k: string) => store.delete(k),
    });
    vi.stubGlobal('fetch', fetchMock);
    fetchMock.mockReset();
    expired.mockReset();
    setSessionExpiredHandler(expired);
    setToken('old');
  });
  afterEach(() => {
    setSessionExpiredHandler(() => {});
    vi.unstubAllGlobals();
  });

  it('トークンが拒否されたら、消して知らせる', async () => {
    fetchMock.mockResolvedValue(reply(401));
    await expect(fetchStats()).rejects.toMatchObject({ status: 401 });
    expect(getToken()).toBeNull();
    expect(expired).toHaveBeenCalledTimes(1);
  });

  it('サーバーの一時的なエラーではログアウトさせない', async () => {
    fetchMock.mockResolvedValue(reply(500));
    await expect(fetchStats()).rejects.toMatchObject({ status: 500 });
    expect(getToken()).toBe('old');
    expect(expired).not.toHaveBeenCalled();
  });

  it('パスワード違いは、期限切れとして扱わない', async () => {
    fetchMock.mockResolvedValue(reply(401));
    await expect(login('a@example.com', 'wrong')).rejects.toMatchObject({ status: 401 });
    expect(expired).not.toHaveBeenCalled();
  });

  it('退会のパスワード違い（422）では、ログインしたままにしてエラーを返す', async () => {
    fetchMock.mockResolvedValue(reply(422));
    await expect(deleteAccount('wrong')).rejects.toMatchObject({ status: 422, message: 'エラー' });
    expect(getToken()).toBe('old');
    expect(expired).not.toHaveBeenCalled();
  });

  it('退会に成功したときの、本文のない返事（204）を受け取れる', async () => {
    fetchMock.mockResolvedValue(new Response(null, { status: 204 }));
    await expect(deleteAccount('password123')).resolves.toBeNull();
    expect(fetchMock.mock.calls[0][0]).toBe('/api/me/deletion');
    expect(fetchMock.mock.calls[0][1]).toMatchObject({ method: 'POST', body: JSON.stringify({ password: 'password123' }) });
  });

  it('返事を待つ間にログインし直していたら、新しいトークンは消さない', async () => {
    fetchMock.mockImplementation(async () => { setToken('new'); return reply(401); });
    await expect(fetchStats()).rejects.toMatchObject({ status: 401 });
    expect(getToken()).toBe('new');
    expect(expired).not.toHaveBeenCalled();
  });
});
