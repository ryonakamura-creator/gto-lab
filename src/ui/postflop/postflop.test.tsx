// @vitest-environment jsdom
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { comboIndex, parseCards } from '../../engine/cards';
import { parseRange } from '../../engine/range';
import type { LineMove, Player, PostflopConfig } from '../../solver/postflop';
import { postflopSolver } from '../../workers/client';
import { SolverView } from '../SolverView';
import { reset } from '../testing';
import { HandGtoView } from './HandGtoView';
import { openSpot, type HandSpot } from './handSpot';
import { PostflopTrainer } from './PostflopTrainer';
import { PostflopView } from './PostflopView';

// ワーカーの代わりに、同じ計算をその場で行う（本物の答えで画面を確かめる）
vi.mock('../../workers/client', async () => {
  const { PostflopSolver } = await import('../../solver/postflop');
  const make = () => {
    let s: InstanceType<typeof PostflopSolver>;
    return {
      postflop: async (c: PostflopConfig) => { s = new PostflopSolver(c); return Promise.resolve({ exploitability: s.solve(40, 0.01), iterations: s.iteration, ms: 1 }); },
      postflopLine: async (line: LineMove[], hero: Player, combo: number) => Promise.resolve(s.follow(line, hero, combo)),
      postflopView: async (path: number[]) => Promise.resolve(s.view(path)),
    };
  };
  return { postflopSolver: make(), postflopTrainer: make(), solver: {} };
});

afterEach(reset);
/** 表に 169 個のボタンがあり、getByRole では遅いので、文字で探す。 */
const click = (name: string) => fireEvent.click([...document.querySelectorAll('button')].find((b) => b.textContent.startsWith(name))!);

describe('ターン・リバーのソルバー', () => {
  it('計算して、選択肢をたどり、マスの内訳を見て、最初に戻れる', async () => {
    render(<PostflopView />);
    click('計算する');
    expect(await screen.findByText(/BB の番/)).toBeTruthy();
    fireEvent.click(screen.getByLabelText(/^KJs: チェック/));
    expect(screen.getByText('KJs の内訳（選ぶ割合と EV）')).toBeTruthy();

    click('ベット 1.8bb');
    expect(await screen.findByText(/BTN の番（コールに 1.8bb）/)).toBeTruthy();
    click('フォールド');
    expect(await screen.findByText('BB がポットを取って終わりです。')).toBeTruthy();
    click('最初');
    expect(await screen.findByText(/BB の番/)).toBeTruthy();
  });

  it.each([
    ['場のカード（4 枚か 5 枚）', 'Ks 8d', '場のカードは、ターンなら 4 枚'],
    ['場のカード（4 枚か 5 枚）', 'KsKs8d3c', '重ならないカード'],
    ['BB（先に行動する人）', 'ほげ', 'BB のレンジを読み取れません'],
  ])('%s に「%s」と書くと、日本語で理由を出す', async (label, value, message) => {
    render(<PostflopView />);
    fireEvent.change(screen.getByLabelText(label), { target: { value } });
    click('計算する');
    expect((await screen.findByRole('alert')).textContent).toContain(message);
  });
});

describe('GTO 相手の練習', () => {
  it('選ぶまで答えを見せず、選ぶと採点し、最後まで打つと相手の手札が見える', async () => {
    render(<PostflopTrainer />);
    click('始める');
    for (let i = 0; i < 6; i++) {
      await waitFor(() => expect(screen.queryByText('次のハンド') ?? document.querySelector('.pf-choice:not(:disabled)')).toBeTruthy());
      if (screen.queryByText('次のハンド')) break;
      expect(document.querySelector('.ev-chip')).toBeNull();
      const choices = [...document.querySelectorAll<HTMLButtonElement>('.pf-choice')];
      fireEvent.click(choices.find((b) => /チェック|コール/.test(b.textContent))!);
      expect(within(screen.getByRole('status')).getByText(/GTO 通り|ミス/)).toBeTruthy();
      click('続ける');
    }
    expect(await screen.findByText('相手の手札')).toBeTruthy();
    const saved = JSON.parse(localStorage.getItem('gto-lab:postflop-stats')!) as { n: number };
    expect(saved.n).toBeLessThanOrEqual(2);
  });
});

describe('対戦のハンドを GTO で見る', () => {
  const [a, b] = parseCards('KdQh');
  /** BB のあなたが KQ でチェックし、ベットされてコールした */
  const spot: HandSpot = {
    config: { board: parseCards('Ks8d3c7h2s'), ranges: [parseRange('22+, KQ, KJ, A8, T9, JT'), parseRange('22+, AK, KQ, A8, T9, JT')], pot: 5, stack: 50, betSizes: [0.66], raiseSize: 0.6, maxRaises: 1 },
    names: ['あなた（BB）', 'CPU2（BTN）'], hero: 0, combo: comboIndex(a, b), story: ['あなた（BB）がチェック', 'CPU2（BTN）が3.3bb をベット'],
    line: [{ player: 0, kind: 'check', to: 0 }, { player: 1, kind: 'raise', to: 3.3 }, { player: 0, kind: 'call', to: 0 }],
  };

  it('何も入力しなくても解いて、選んだ手と比べる', async () => {
    render(<HandGtoView spot={spot} />);
    expect(screen.getByRole('status').textContent).toContain('計算しています');
    const mine = (await screen.findByText('← あなた')).closest('tr')!;
    expect(mine.textContent).toMatch(/^コール ← あなた\d+%/);
    expect(screen.getByText(/GTO 通り|小さなミス|✗ ミス|参考/)).toBeTruthy();
    expect(document.querySelector('.combo-table tr.mine')!.textContent).toContain('K♦Q♥');
  });

  it('計算に失敗したら知らせ、もう一度計算できる', async () => {
    vi.spyOn(postflopSolver, 'postflop').mockRejectedValueOnce(new Error('計算プログラムを読み込めませんでした'));
    render(<HandGtoView spot={spot} />);
    expect((await screen.findByRole('alert')).textContent).toContain('読み込めませんでした');
    click('もう一度計算する');
    expect(await screen.findByText('← あなた')).toBeTruthy();
  });

  it('ソルバーのタブで開き、「自分で場面を決める」でいつもの画面に戻る', () => {
    const go = (f: () => void) => act(() => { f(); window.dispatchEvent(new HashChangeEvent('hashchange')); });
    go(() => openSpot(spot));
    render(<SolverView />);
    expect(screen.getByText(/あなたのハンドを/)).toBeTruthy();
    go(() => { location.hash = '#solver'; });
    expect(screen.getByRole('button', { name: 'ターン・リバー' })).toBeTruthy();
  });
});
