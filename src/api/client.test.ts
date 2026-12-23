import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { health } from './client';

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
