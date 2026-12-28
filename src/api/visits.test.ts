import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { VISITS_KEY, recordVisit, stopCounting, weekOf } from './visits';

describe('recordVisit', () => {
  const fetchMock = vi.fn<typeof fetch>();
  const store = new Map<string, string>();
  const sent = () => fetchMock.mock.calls.map(([, init]) => Object.fromEntries(init!.body as URLSearchParams));
  beforeEach(() => {
    store.clear();
    fetchMock.mockReset().mockImplementation(async () => new Response(null, { status: 204 }));
    vi.useFakeTimers({ now: Date.UTC(2026, 11, 30, 3) }); // 日本時間 12/30（水）12:00
    vi.stubGlobal('fetch', fetchMock);
    vi.stubGlobal('navigator', { webdriver: false });
    vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => { store.set(k, v); }, removeItem: (k: string) => { store.delete(k); } });
  });
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

  it('同じ日は 1 回だけ。次の日は「また来た人」、次の週は「週で初めて」として送る', async () => {
    await recordVisit('open');
    await recordVisit('open');
    vi.setSystemTime(Date.UTC(2026, 11, 31, 3));
    await recordVisit('open');
    vi.setSystemTime(Date.UTC(2027, 0, 4, 3)); // 次の月曜
    await recordVisit('open');
    expect(sent()).toEqual([
      { event: 'open', first_in_week: '1', repeater: '0' },
      { event: 'open', first_in_week: '0', repeater: '1' },
      { event: 'open', first_in_week: '1', repeater: '1' },
    ]);
  });

  it('送るのは 3 つの項目だけで、ログイン情報は付けない', async () => {
    store.set('gto-lab:token', 'secret');
    await recordVisit('play');
    const [, init] = fetchMock.mock.calls[0];
    expect(Object.keys(sent()[0])).toEqual(['event', 'first_in_week', 'repeater']);
    expect(init!.headers).toBeUndefined();
    expect(init!.credentials).toBe('omit');
  });

  it('届かなかったら、次に呼ばれたときに同じ内容で送り直す', async () => {
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 502 })).mockRejectedValueOnce(new TypeError('Failed to fetch'));
    await recordVisit('open');
    await recordVisit('open');
    await recordVisit('open');
    await recordVisit('open');
    expect(sent()).toEqual(Array(3).fill({ event: 'open', first_in_week: '1', repeater: '0' }));
  });

  it('返事を待っている間に呼ばれても、二重に送らない', async () => {
    await Promise.all([recordVisit('open'), recordVisit('open')]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('運営者のブラウザと自動操作のブラウザは数えない。記録が壊れていても止まらない', async () => {
    stopCounting();
    await recordVisit('open');
    expect(fetchMock).not.toHaveBeenCalled();
    store.set(VISITS_KEY, '{壊れた');
    vi.stubGlobal('navigator', { webdriver: true });
    await recordVisit('open');
    expect(fetchMock).not.toHaveBeenCalled();
    vi.stubGlobal('navigator', { webdriver: false });
    await recordVisit('open');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('週は月曜から始まる', () => {
    expect(['2026-12-28', '2027-01-03', '2027-01-04'].map(weekOf)).toEqual(['2026-12-28', '2026-12-28', '2027-01-04']);
  });
});
