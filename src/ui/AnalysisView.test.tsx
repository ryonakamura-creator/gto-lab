// @vitest-environment jsdom
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { setToken } from '../api/client';
import { AnalysisView } from './AnalysisView';
import { SAMPLE, checkAnswer } from './sample';
import { USER, fakeServer, noServer, reset, show, type Reply } from './testing';

afterEach(reset);

const spot = SAMPLE.reviews[0];
const best = spot.options.find((o) => o.id === spot.best_id)!;
const worst = spot.options.reduce((a, b) => (b.ev < a.ev ? b : a));
/** 復習の問題（選択肢のボタン）が入っている枠 */
const quiz = async () => within((await screen.findByRole('heading', { name: /今日の復習/ })).closest('section')!);

describe('サンプル', () => {
  it('サーバーがなくても、復習を解いて次へ進める', async () => {
    noServer();
    show(<AnalysisView />);
    await userEvent.click(screen.getByRole('button', { name: 'サンプルを見る' }));
    const total = SAMPLE.stats.summary.due_reviews;
    expect(screen.getByRole('heading', { name: `今日の復習（残り ${total} 問）` })).toBeTruthy();
    await userEvent.click((await quiz()).getByRole('button', { name: best.label }));
    expect(screen.getByText('正解！')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: '次の問題' }));
    expect(await screen.findByRole('heading', { name: `今日の復習（残り ${total - 1} 問）` })).toBeTruthy();
    expect(screen.queryByText('正解！')).toBeNull();
  });
});

describe('復習の問題の見せ方', () => {
  const open = async (d: object) => {
    setToken('tok');
    fakeServer({ 'GET /me': { body: { user: USER } }, 'GET /stats': { body: SAMPLE.stats }, 'GET /reviews': { body: [{ ...spot, ...d }] } });
    show(<AnalysisView />);
    await quiz();
  };
  const cards = (label: RegExp) => screen.getByText(label).nextElementSibling!.children;

  it('場のカードと手札を分けて見せ、まだ開いていないカードは枠だけにする', async () => {
    await open({ street: 1, board: 'Ts7h2c', hole_cards: 'AhKd', position: 'CO' });
    expect(cards(/^場のカード（フロップ）/)).toHaveLength(5);
    expect(document.querySelectorAll('.review-table .slot')).toHaveLength(2);
    expect(cards(/^あなたの手札（CO）/)).toHaveLength(2);
  });

  it('プリフロップでは、場のカードを出さない', async () => {
    await open({ street: 0, board: '' });
    expect(screen.queryByText(/^場のカード/)).toBeNull();
  });

  it('苦手な場面は上位だけを出し、押すと全部見られる', async () => {
    await open({});
    const rows = () => document.querySelectorAll('.spots tbody tr').length;
    expect(rows()).toBe(5);
    await userEvent.click(screen.getByRole('button', { name: /場面も見る/ }));
    expect(rows()).toBe(SAMPLE.stats.spots.length);
  });
});

describe('ログイン中の復習', () => {
  const answered = (choiceId: string) => ({ ...checkAnswer(spot, choiceId), decision: { ...spot, next_review_on: '2027-01-02', correct_answers_left: 3 } });
  const start = (routes: Record<string, Reply | ((b: unknown) => Reply)>) => {
    setToken('tok');
    const calls = fakeServer({ 'GET /me': { body: { user: USER } }, 'GET /stats': { body: SAMPLE.stats }, 'GET /reviews': { body: [spot] }, ...routes });
    show(<AnalysisView />);
    return calls;
  };
  const choose = async (label: string) => userEvent.click((await quiz()).getByRole('button', { name: label }));

  it('間違えると、損失と最善手と、次に出る日を見せる', async () => {
    start({ [`PATCH /reviews/${spot.id}`]: { body: answered(worst.id) } });
    await choose(worst.label);
    const loss = (spot.best_ev - worst.ev).toFixed(2);
    expect(await screen.findByText(`まだ最善ではありません（−${loss}bb）`)).toBeTruthy();
    expect(screen.getByText(new RegExp(`最善: ${spot.best_label}`))).toBeTruthy();
    expect(screen.getByText(/1\/2 にまた出ます。あと 3 回/)).toBeTruthy();
  });

  it('通信に失敗したら知らせて、もう一度選べる', async () => {
    let n = 0;
    const calls = start({ [`PATCH /reviews/${spot.id}`]: () => (n++ ? { body: answered(best.id) } : { status: 500 }) });
    await choose(best.label);
    expect((await screen.findByRole('alert')).textContent).toContain('答え合わせができませんでした');
    await choose(best.label);
    expect(await screen.findByText('正解！')).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(calls.filter((c) => c.route.startsWith('PATCH')).map((c) => c.body)).toEqual([{ choice_id: best.id }, { choice_id: best.id }]);
  });

  describe('AI コーチ', () => {
    const ask = async (coach: Reply) => {
      start({ [`PATCH /reviews/${spot.id}`]: { body: answered(best.id) }, [`POST /decisions/${spot.id}/coach`]: coach });
      await choose(best.label);
      await userEvent.click(await screen.findByRole('button', { name: 'AI コーチに理由を聞く' }));
    };
    const answer = { verdict: '結論の文です', best_action_id: best.id, points: [{ text: '理由の文です', figures: [] }], tip: '次の一手' };

    it('照合に通った解説は、本文を見せる', async () => {
      await ask({ body: { status: 'verified', answer, problems: [], attempts: 1, model: 'test' } });
      expect(await screen.findByText('結論の文です')).toBeTruthy();
      expect(screen.getByText('数字を照合済み')).toBeTruthy();
    });

    it('照合に通らなかった解説は、返ってきても本文を見せない', async () => {
      await ask({ body: { status: 'rejected', answer, problems: ['勝率 60% が計算結果にありません'], attempts: 2, model: 'test' } });
      expect(await screen.findByText(/合わない数字があったため表示していません/)).toBeTruthy();
      expect(screen.getByText('勝率 60% が計算結果にありません')).toBeTruthy();
      expect(screen.queryByText('結論の文です')).toBeNull();
    });
  });
});
