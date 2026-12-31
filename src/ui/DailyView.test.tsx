// @vitest-environment jsdom
import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DailyView } from './DailyView';
import { questionOf } from './daily';
import { reset } from './testing';

const at = (iso: string) => vi.setSystemTime(new Date(iso));
beforeEach(() => { vi.useFakeTimers(); at('2027-01-05T12:00:00+09:00'); });
afterEach(reset);

const { question: q } = questionOf('2027-01-05');
const best = q.options.find((o) => o.id === q.bestId)!;
const wrong = q.options.find((o) => o.id !== q.bestId)!;
const choose = (label: string) => fireEvent.click(screen.getByRole('button', { name: label }));

describe('今日の 1 問', () => {
  it('選ぶまで答えを見せず、選ぶと答えと解説が出る', () => {
    render(<DailyView />);
    expect(screen.getByText('第 6 問')).toBeTruthy();
    expect(screen.queryByText(/が最善？/)).toBeNull();
    expect(document.querySelector('.ev-chip')).toBeNull();
    choose(best.label);
    expect(screen.getByRole('status').textContent).toContain('正解！');
    expect(screen.getByText(`なぜ「${best.label}」が最善？`)).toBeTruthy();
  });

  it('間違えると最善手を見せ、開き直しても選び直せない', () => {
    const { unmount } = render(<DailyView />);
    choose(wrong.label);
    expect(screen.getByRole('status').textContent).toContain(`最善は「${best.label}」です`);
    unmount();
    render(<DailyView />);
    expect(screen.getByRole('status').textContent).toContain('1 問中 0 問正解');
    for (const o of q.options) expect(screen.getByRole<HTMLButtonElement>('button', { name: new RegExp(`^${o.label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[+-]`) }).disabled).toBe(true);
  });

  it('開いたまま日本時間の 0 時を過ぎたら、戻ってきたときに次の問題を出す', () => {
    render(<DailyView />);
    choose(best.label);
    at('2027-01-05T23:59:00+09:00');
    act(() => { document.dispatchEvent(new Event('visibilitychange')); });
    expect(screen.getByText('第 6 問')).toBeTruthy();
    at('2027-01-06T00:01:00+09:00');
    act(() => { document.dispatchEvent(new Event('visibilitychange')); });
    expect(screen.getByText('第 7 問')).toBeTruthy();
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('保存した記録が壊れていても開ける', () => {
    localStorage.setItem('gto-lab:daily', '{こわれた');
    render(<DailyView />);
    choose(best.label);
    expect(screen.getByRole('status').textContent).toContain('1 日連続');
  });
});
