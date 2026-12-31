// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PostflopConfig } from '../../solver/postflop';
import { reset } from '../testing';
import { PostflopTrainer } from './PostflopTrainer';
import { PostflopView } from './PostflopView';

// ワーカーの代わりに、同じ計算をその場で行う（本物の答えで画面を確かめる）
vi.mock('../../workers/client', async () => {
  const { PostflopSolver } = await import('../../solver/postflop');
  const make = () => {
    let s: InstanceType<typeof PostflopSolver>;
    return {
      postflop: async (c: PostflopConfig) => { s = new PostflopSolver(c); return Promise.resolve({ exploitability: s.solve(40, 0.01), iterations: s.iteration, ms: 1 }); },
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
