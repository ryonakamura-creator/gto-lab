import { describe, expect, it } from 'vitest';
import { parseCards } from '../engine/cards';
import { QUESTIONS, answerDaily, questionOf, type DailyRecord } from './daily';
import { TERM_BY_ID } from './glossary';

describe('今日の 1 問の問題', () => {
  it('60 問あり、同じ場面はない', () => {
    expect(QUESTIONS).toHaveLength(60);
    expect(new Set(QUESTIONS.map((q) => q.holeCards + q.board + q.story.join())).size).toBe(60);
  });

  it('カードの枚数が合い、重なりがない', () => {
    for (const q of QUESTIONS) {
      const cards = parseCards(q.holeCards + q.board);
      expect(cards).toHaveLength(2 + [0, 3, 4, 5][q.street]);
      expect(new Set(cards).size).toBe(cards.length);
    }
  });

  it('答えは EV が一番高い手で、2 番目とはっきり差がある', () => {
    for (const q of QUESTIONS) {
      const [first, second] = [...q.options].sort((a, b) => b.ev - a.ev);
      expect(first.id).toBe(q.bestId);
      expect(first.ev - second.ev).toBeGreaterThan(0.58); // 0.6bb 以上（保存するときの丸めの分だけゆるめる）
    }
  });

  it('答えが 1 種類にかたよらない', () => {
    for (const id of ['fold', 'check', 'call']) expect(QUESTIONS.filter((q) => q.bestId === id).length, id).toBeLessThanOrEqual(30);
  });

  it('解説の用語は、用語集にある', () => {
    for (const q of QUESTIONS) {
      expect(q.points.length).toBeGreaterThan(0);
      for (const p of [q.summary, ...q.points].flat()) if (typeof p !== 'string') expect(TERM_BY_ID.has(p.term), p.term).toBe(true);
    }
  });
});

describe('出題の日付', () => {
  it('毎日 1 問ずつ進み、全部出したら最初に戻る', () => {
    expect(questionOf('2026-12-31')).toEqual({ no: 1, question: QUESTIONS[0] });
    expect(questionOf('2027-01-01')).toEqual({ no: 2, question: QUESTIONS[1] });
    expect(questionOf('2027-03-01')).toEqual({ no: 61, question: QUESTIONS[0] });
  });
  it('時計が昔になっている端末でも、問題は出る', () => expect(questionOf('2020-01-01').no).toBe(1));
});

describe('記録', () => {
  const best = (day: string) => questionOf(day).question.bestId;
  const wrong = (day: string) => questionOf(day).question.options.find((o) => o.id !== best(day))!.id;

  it('続けて答えると連続が伸び、間違えても途切れない。1 日あくと 1 に戻る', () => {
    let r: DailyRecord = answerDaily(null, '2026-12-31', best('2026-12-31'));
    expect(r).toMatchObject({ streak: 1, answered: 1, correct: 1 });
    r = answerDaily(r, '2027-01-01', wrong('2027-01-01'));
    expect(r).toMatchObject({ streak: 2, answered: 2, correct: 1 });
    r = answerDaily(r, '2027-01-03', best('2027-01-03'));
    expect(r).toMatchObject({ streak: 1, answered: 3, correct: 2 });
  });

  it('同じ日に選び直しても、記録は変わらない', () => {
    const r = answerDaily(null, '2026-12-31', wrong('2026-12-31'));
    expect(answerDaily(r, '2026-12-31', best('2026-12-31'))).toBe(r);
  });
});
