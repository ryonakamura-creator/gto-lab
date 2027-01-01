// @vitest-environment jsdom
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../App';
import { setToken } from '../api/client';
import { formatCards } from '../engine/cards';
import { analyze } from '../game/ev';
import { solver } from '../workers/client';
import { PlayView } from './PlayView';
import { openedSpot } from './postflop/handSpot';
import { USER, fakeServer, noServer, reset, show } from './testing';

// 配られるカードを毎回同じにする
vi.mock('../engine/rng', async (original) => ({ ...(await original<typeof import('../engine/rng')>()), randomSeed: () => 7 }));
// Web Worker は使えないので、本物の計算を少ない回数でそのまま呼ぶ
vi.mock('../workers/client', () => ({ solver: { analyze: vi.fn() } }));
const analyzeMock = vi.mocked(solver.analyze);

beforeEach(() => {
  vi.useFakeTimers();
  analyzeMock.mockReset().mockImplementation(async (s, hero, history, _rollouts, seed) => analyze(s, hero, history, 20, seed));
  vi.stubGlobal('scrollTo', vi.fn());
});
afterEach(reset);

/** CPU の手番が進むのを待つ。 */
const wait = (ms = 700) => act(() => vi.advanceTimersByTimeAsync(ms));
const actions = () => [...document.querySelectorAll<HTMLButtonElement>('.actions .btn.act')];
const ready = () => actions().some((b) => !b.disabled);
const finished = () => screen.queryByRole('button', { name: '次のハンド' });
const press = async (el: HTMLElement) => { fireEvent.click(el); await wait(0); };
const untilTurn = async () => { for (let i = 0; i < 40 && !ready() && !finished(); i++) await wait(); };
/** お金をかけずに続ける手（チェックかコール）を選ぶ。 */
const passive = () => actions().find((b) => /チェック|コール/.test(b.textContent)) ?? actions()[0];
const handsPlayed = () => screen.getByText('ハンド', { selector: '.k' }).nextElementSibling?.textContent;

/** 最後まで打ち、自分が判断した回数を返す。 */
async function playHand(): Promise<number> {
  let n = 0;
  for (; n < 20; n++) {
    await untilTurn();
    if (finished()) return n;
    await press(passive());
  }
  throw new Error('ハンドが終わらない');
}

describe('CPU 対戦', () => {
  it('最後まで打つと、判断した回数だけ振り返りが出て、成績に 1 ハンド足される', async () => {
    noServer();
    show(<PlayView />);
    const n = await playHand();
    expect(n).toBeGreaterThan(0);
    expect(within(document.querySelector<HTMLElement>('table.review')!).getAllByRole('row')).toHaveLength(n + 1);
    expect(handsPlayed()).toBe('1');
    await press(finished()!);
    expect(finished()).toBeNull();
    expect(handsPlayed()).toBe('1');
  });

  it('2 人で進んだターンとリバーの判断に「GTO で見る」が出て、押すとその場面を開く', async () => {
    noServer();
    show(<PlayView />);
    const link = () => screen.queryAllByRole('button', { name: 'GTO で見る' }).at(-1);
    for (let i = 0; i < 12 && !link(); i++) { if (finished()) await press(finished()!); await playHand(); }
    const cell = link()!.closest('td')!.textContent;
    await press(link()!);
    expect(location.hash).toBe('#solver/hand');
    const { config, line, hero } = openedSpot()!;
    expect(cell).toContain(formatCards(config.board));
    expect(line.at(-1)!.player).toBe(hero);
  });

  it('降りた CPU の手札は消え、場のカードと最後の手札はめくれて出る', async () => {
    noServer();
    show(<PlayView />);
    const cpus = () => [...document.querySelectorAll<HTMLElement>('.seat:not(.hero)')];
    for (let i = 0; i < 20 && !finished(); i++) {
      await untilTurn();
      for (const seat of cpus()) expect(seat.querySelectorAll('.cards').length).toBe(seat.classList.contains('folded') ? 0 : 1);
      if (!finished()) await press(passive());
    }
    const showdown = !!screen.queryByText(/^ショーダウン:/);
    expect(document.querySelectorAll('.center .flip').length).toBe(5);
    expect(showdown).toBe(true);
    expect(document.querySelectorAll('.seat .flip').length).toBe(cpus().filter((c) => !c.classList.contains('folded')).length * 2);
    expect(document.querySelectorAll('.pot-win').length).toBe(document.querySelectorAll('.seat.won').length);
  });

  it('「答え合わせ」では、行動するまで EV を見せない', async () => {
    noServer();
    show(<PlayView />);
    await untilTurn();
    expect(actions().some((b) => b.textContent.includes('EV'))).toBe(false);
    expect(document.querySelector('.ev-list')).toBeNull();
    await press(passive());
    expect(document.querySelector('.ev-row.chosen')).toBeTruthy();
  });

  it('「常に表示」では、行動する前から EV を見せる', async () => {
    noServer();
    show(<PlayView />);
    await press(screen.getByRole('button', { name: /設定/ }));
    await press(screen.getByRole('button', { name: '常に表示' }));
    await untilTurn();
    expect(actions().every((b) => b.textContent.includes('EV'))).toBe(true);
  });

  it('計算に失敗しても、もう一度計算すれば続けられる', async () => {
    noServer();
    analyzeMock.mockRejectedValueOnce(new Error('計算プログラムを読み込めませんでした'));
    show(<PlayView />);
    for (let i = 0; i < 40 && !screen.queryByRole('alert'); i++) await wait();
    expect(screen.getByRole('alert').textContent).toContain('EV を計算できませんでした');
    expect(ready()).toBe(false);
    await press(screen.getByRole('button', { name: 'もう一度計算する' }));
    expect(screen.queryByRole('alert')).toBeNull();
    expect(ready()).toBe(true);
  });

  it('保存に失敗したら、同じ番号で送り直す（サーバーで二重に保存されない）', async () => {
    setToken('tok');
    let n = 0;
    const calls = fakeServer({ 'GET /me': { body: { user: USER } }, 'POST /hands': () => (n++ ? { status: 201, body: {} } : { status: 500 }) });
    show(<PlayView />);
    await playHand();
    await wait(0);
    await press(screen.getByRole('button', { name: 'もう一度保存' }));
    expect(screen.getByText(/✓ 保存しました/)).toBeTruthy();
    const keys = calls.filter((c) => c.route === 'POST /hands').map((c) => (c.body as { hand: { client_key: string } }).hand.client_key);
    expect(keys).toHaveLength(2);
    expect(keys[0]).toBeTruthy();
    expect(keys[1]).toBe(keys[0]);
  });
});

describe('画面の切り替え', () => {
  const go = async (hash: string) => { location.hash = hash; await act(async () => { window.dispatchEvent(new HashChangeEvent('hashchange')); }); };

  it('用語集を見て戻っても、同じハンドの続きから遊べる', async () => {
    noServer();
    Element.prototype.scrollIntoView = vi.fn();
    render(<App />);
    await untilTurn();
    await press(passive());
    const log = document.querySelector('.log')!.textContent;
    const table = document.querySelector('.poker-table');
    await go('#glossary/ev');
    expect(screen.getByRole('heading', { name: '用語集' })).toBeTruthy();
    expect(document.querySelector('.gterm.target')?.id).toBe('term-ev');
    await go('#play');
    expect(screen.queryByRole('heading', { name: '用語集' })).toBeNull();
    expect(document.querySelector('.poker-table')).toBe(table);
    expect(document.querySelector('.log')!.textContent).toContain(log);
  });
});
