// @vitest-environment jsdom
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { VISITS_KEY } from '../../api/visits';
import { fakeServer, noServer, reset, show } from '../testing';
import { DrillView } from './DrillView';
import { STACKS } from '../../solver/sizes';
import { loadTable } from './preflopDrill';

vi.mock('../../workers/client', () => ({ postflopDrill: { postflop: () => Promise.reject(new Error('計算できませんでした')) } }));
// 答えのファイルは大きく、混んでいると最初の読み込みに 1 秒以上かかる
beforeAll(() => Promise.all(STACKS.map(loadTable)));
beforeEach(noServer);
afterEach(reset);
/** 表に 169 個のボタンがあり、getByRole では遅いので、文字で探す。 */
const button = (name: string) => [...document.querySelectorAll('button')].find((b) => b.textContent.startsWith(name))!;
const answer = async () => { await waitFor(() => expect(document.querySelector('.pf-choice')).toBeTruthy()); fireEvent.click(document.querySelector('.pf-choice')!); };

describe('問題ドリルの画面', () => {
  it('5 問解くと、正誤と理由が出て、最後に結果とクセが出る', async () => {
    show(<DrillView />);
    fireEvent.click(button('すぐ表示'));
    fireEvent.click(button('5 問'));
    fireEvent.click(button('始める'));
    for (let i = 1; i <= 5; i++) {
      expect(await screen.findByText(`${i} / 5 問目`)).toBeTruthy();
      await answer();
      expect(document.querySelectorAll('.seat')).toHaveLength(8);
      expect(screen.getByRole('status').textContent).toMatch(/正解|おしい/);
      expect(screen.getByRole('group', { name: 'くわしい解説' }).children.length).toBeGreaterThan(2);
      expect(document.querySelector('.drill-spot')!.textContent).toMatch(/^あなたの席 (UTG1?|LJ|HJ|CO|BTN|SB|BB)手札/);
      fireEvent.click(button(i < 5 ? '次の問題' : '結果を見る'));
    }
    expect(screen.getByText(/結果: 5 問中/)).toBeTruthy();
    expect(screen.getByText('今回のクセ')).toBeTruthy();
    fireEvent.click(button('条件を変える'));
    expect(screen.getByText('これまでのクセ（通算）')).toBeTruthy();
  });

  it('1 問答えると、解いた人として 1 回だけ数える', async () => {
    const calls = fakeServer({}), sent = () => calls.filter((c) => c.route === 'POST /visits').length;
    show(<DrillView />);
    await waitFor(() => expect(sent()).toBe(1)); // 開いた人
    fireEvent.click(button('すぐ表示'));
    fireEvent.click(button('始める'));
    await screen.findByText('の番', { exact: false });
    expect(sent()).toBe(1); // 見ただけでは数えない
    await answer();
    await waitFor(() => expect(JSON.parse(localStorage.getItem(VISITS_KEY)!)).toHaveProperty('drill'));
    fireEvent.click(button('次の問題') ?? button('このハンド'));
    await answer();
    expect(sent()).toBe(2);
  });

  it('ほかの人が 1 人ずつ動き、自分の番が来るまで答えられない', async () => {
    show(<DrillView />);
    fireEvent.click(button('BB'));
    fireEvent.click(button('始める'));
    const flow = await screen.findByRole('list', { name: 'ここまでの流れ' });
    expect(flow.textContent).toBe('UTG …');
    expect(document.querySelector('.pf-choice')).toBeNull();
    await waitFor(() => expect(flow.children.length).toBe(2));
    expect(flow.children[0].textContent).toMatch(/^UTG (フォールド|コール|レイズ|オールイン)/);
    fireEvent.click(button('自分の番まで'));
    expect(flow.textContent).toMatch(/あなた の番$/);
    expect(document.querySelectorAll('.pf-choice').length).toBeGreaterThan(1);
  });

  it('答えると、残りの人が動いてから、手札が開く', async () => {
    show(<DrillView />);
    fireEvent.click(button('1 人ずつ動く'));
    fireEvent.click(button('UTG'));
    fireEvent.click(button('始める'));
    await waitFor(() => expect(document.querySelector('.pf-choice.act-raise')).toBeTruthy());
    const faces = () => document.querySelectorAll('.pcard:not(.back)').length;
    expect(faces()).toBe(2);
    fireEvent.click(document.querySelector('.pf-choice.act-raise')!);
    expect(faces()).toBe(2);
    await waitFor(() => expect(document.querySelector('.drill-after')!.textContent).not.toContain('動いています'), { timeout: 6000 });
    expect(screen.getByRole('list', { name: 'ここまでの流れ' }).children.length).toBeGreaterThan(1);
  }, 10_000);

  it('人数を選ぶと席が変わり、なくなった席を選んでいたら、おまかせに戻る', async () => {
    show(<DrillView />);
    fireEvent.click(button('LJ'));
    fireEvent.click(button('6 人'));
    expect(button('UTG').getAttribute('aria-pressed')).toBe('true'); // 6 人では、LJ の席を UTG と呼ぶ
    fireEvent.click(button('3 人'));
    expect(button('UTG')).toBeUndefined();
    fireEvent.click(button('すぐ表示'));
    fireEvent.click(button('始める'));
    await screen.findByText('の番', { exact: false });
    expect(document.querySelectorAll('.seat')).toHaveLength(3);
  });

  it('問題がない条件では始められず、計算の失敗は画面で知らせる', async () => {
    show(<DrillView />);
    fireEvent.click(button('BB'));
    fireEvent.click(button('自分から仕掛けるか'));
    expect(screen.getByRole('alert').textContent).toContain('BB から仕掛ける問題は');
    expect(button('始める').disabled).toBe(true);
    fireEvent.click(button('リバー'));
    fireEvent.click(button('始める'));
    expect((await screen.findByRole('alert')).textContent).toBe('計算できませんでした');
  });
});
