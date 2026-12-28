import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseCards, type Card } from './engine/cards';
import { computeEquity, type PlayerInput } from './engine/equity';
import { parseRange, rangeCombos } from './engine/range';
import { GUIDES, renderGuide, renderSitemap } from './guides';
import { parseEquityHash } from './ui/equityLink';

const root = new URL('../guide/', import.meta.url);
const source = (slug: string) => readFileSync(new URL(`${slug}/index.html`, root), 'utf8');

/** <table data-check="…"> の行を、[見出し, 数字, …] の配列で読む */
function rows(slug: string): { head: string; nums: number[]; hands?: string }[] {
  const table = new RegExp(`<table data-check="${slug}">[\\s\\S]*?</table>`).exec(source(slug))![0];
  return [...table.matchAll(/<tr(?: data-hands="([^"]+)")?><th scope="row">([^<]+)<\/th>(.*?)<\/tr>/g)].map((m) => ({
    hands: m[1], head: m[2], nums: [...m[3].matchAll(/<td>([\d.]+)%?<\/td>/g)].map((n) => Number(n[1])),
  }));
}
/** 「ポットの 1/3」「ポットと同じ」「ポットの 2 倍」→ ポットに対するベットの大きさ */
function betSize(head: string): number {
  if (head === 'ポットと同じ') return 1;
  const f = /(\d)\/(\d)/.exec(head);
  return f ? Number(f[1]) / Number(f[2]) : Number(/(\d) 倍/.exec(head)![1]);
}
const player = (s: string): PlayerInput => /^([2-9TJQKA][cdhs]){2}$/.test(s)
  ? { kind: 'hand', cards: parseCards(s) as [Card, Card] } : { kind: 'range', range: parseRange(s) };
const equity = (players: string[], board = '') =>
  100 * computeEquity(players.map(player), parseCards(board), { exhaustiveLimit: 2_000, iterations: 200_000, seed: 7 }).equity[0];

describe('解説ページ', () => {
  it('一覧と本文のファイルが 1 対 1 で対応している', () =>
    expect(readdirSync(root).sort()).toEqual(GUIDES.map((g) => g.slug).sort()));

  it.each(GUIDES.map((g) => g.slug))('%s: 共通部品が入り、リンク先がある', (slug) => {
    const html = renderGuide(source(slug), slug);
    expect(html).not.toContain('<!--guide:');
    expect(html.match(/<h1>/g)).toHaveLength(1);
    expect(html).toContain(`<link rel="canonical" href="https://ryonakamura-creator.github.io/gto-lab/guide/${slug}/" />`);
    for (const m of html.matchAll(/href="\.\.\/([a-z-]+)\/"/g)) expect(existsSync(new URL(`${m[1]}/index.html`, root)), m[1]).toBe(true);
    // 計算機へのリンクは、そのまま計算できる入力になっている
    for (const m of html.matchAll(/href="\.\.\/\.\.\/(#equity\/[^"]+)"/g)) {
      const link = parseEquityHash(m[1].replaceAll('&amp;', '&'));
      expect(link).not.toBeNull();
      for (const p of link!.players) expect(player(p)).toBeTruthy();
      expect(() => parseCards(link!.board)).not.toThrow();
    }
  });

  it('サイトマップに全ページが入っている', () => expect(renderSitemap().match(/<loc>/g)).toHaveLength(GUIDES.length + 1));
});

describe('解説ページの数字が計算と合っている', () => {
  it('ポットオッズの表', () => {
    const r = rows('pot-odds');
    expect(r).toHaveLength(6);
    for (const { head, nums } of r) { const b = betSize(head); expect(nums[0], head).toBeCloseTo((100 * b) / (1 + 2 * b), 1); }
  });
  it('MDF の表', () => {
    const r = rows('mdf');
    expect(r).toHaveLength(6);
    for (const { head, nums } of r) {
      const mdf = 100 / (1 + betSize(head));
      expect(nums[0], head).toBeCloseTo(mdf, 1);
      expect(nums[1], head).toBeCloseTo(100 - mdf, 1);
    }
  });
  it('アウツの表', () => {
    const r = rows('outs');
    expect(r).toHaveLength(6);
    for (const { head, nums } of r) {
      const n = parseInt(head, 10);
      expect(nums[0], head).toBeCloseTo((100 * n) / 46, 1);
      expect(nums[1], head).toBeCloseTo(100 * (1 - ((47 - n) * (46 - n)) / (47 * 46)), 1);
    }
  });
  it('レンジの表', () => {
    const r = rows('range');
    expect(r).toHaveLength(4);
    for (const { head, nums } of r) {
      const n = rangeCombos(parseRange(head));
      expect(nums[0], head).toBe(n);
      expect(nums[1], head).toBeCloseTo((100 * n) / 1326, 1);
    }
  });
  it('対決の勝率の表（モンテカルロの誤差 0.5 ポイント以内）', () => {
    const r = rows('equity');
    expect(r).toHaveLength(4);
    for (const { head, nums, hands } of r) {
      expect(Math.abs(equity(hands!.split(' ')) - nums[0]), head).toBeLessThan(0.5);
      expect(nums[0] + nums[1], head).toBeCloseTo(100, 5);
    }
  }, 30_000);
  it('本文の例', () => {
    expect(equity(['KhQh', 'AsAc'], 'Th7h2c3s')).toBeCloseTo(20.45, 1);
    expect(equity(['AhKh', 'QsQc'], 'Th7h2c')).toBeGreaterThan(50);
    expect(Math.round(equity(['JsJh', 'QQ+, AKs, AKo']))).toBe(36);
    expect(Math.round(equity(['JsJh', '77+, ATs+, KQs, AJo+']))).toBe(57);
  }, 30_000);
});

describe('parseEquityHash', () => {
  it('手札・レンジ・ボードを読む', () =>
    expect(parseEquityHash('#equity/p=JsJh&p=QQ%2B%2C%20AKs&b=Th7h2c')).toEqual({ players: ['JsJh', 'QQ+, AKs'], board: 'Th7h2c' }));
  it('入力がない・人数が足りないときは使わない', () => {
    expect(parseEquityHash('#equity')).toBeNull();
    expect(parseEquityHash('#equity/p=JsJh')).toBeNull();
  });
});
