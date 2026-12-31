/**
 * 「今日の 1 問」の問題（src/data/daily.json）を作る。
 *
 * CPU 同士に打たせた中から場面を選び、アプリと同じ EV 計算（analyze）で答えを決める。
 * 計算は乱数を使うので、答えがぶれる場面は出題できない。乱数を変えて 4 回計算し、
 * 毎回同じ手が最善で、2 番目の手とはっきり差がつく場面だけを残す。
 *
 *   npm run gen:daily     CPU を最大 8 つ使って作る（数分）
 */
import { fork } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { formatCards } from '../src/engine/cards';
import { classOfCards } from '../src/engine/range';
import { mulberry32 } from '../src/engine/rng';
import { PREFLOP_TOP, policy, sample, setCpuStyle } from '../src/game/cpu';
import { explain } from '../src/game/explain';
import { analyze, type Analysis, type CpuDecision } from '../src/game/ev';
import { BB, STREET_NAMES, applyAction, fmtBb, live, newHand, options, positionName, pot, raisesThisStreet, toCall, type HandState, type LogEntry } from '../src/game/holdem';
import type { DailyQuestion } from '../src/ui/daily';
import { HERO, isClose } from '../src/ui/play/model';

/** ストリートごとの問題数（プリフロップ、フロップ、ターン、リバー）。合わせて 60 問 = 約 2 か月分。 */
const QUOTA = [14, 18, 15, 13];
const STACK = 100;
/** 2 番目の手との EV の差（bb）。小さいと答えがぶれ、大きいと簡単すぎる。 */
const MIN_GAP = 0.6, MAX_GAP = 8;
/** フォールドが答えのときの上限。これより大きいと、考えなくても分かる問題になる。 */
const MAX_FOLD_GAP = 4;

/** 出題する手札の範囲（上位何割か）。弱すぎる手は、そもそも参加しない場面になる。 */
const MAX_TOP = 0.45;

/** 選択肢として出す手。大きすぎるオールインは、この CPU にしか通じないので出さない。 */
const usable = (a: Analysis) => a.options.filter((o) => !o.oversized);
const gapOf = (a: Analysis) => {
  const [first, second] = usable(a).map((o) => o.ev).sort((x, y) => y - x);
  return first - second;
};
const clear = (a: Analysis) => gapOf(a) >= MIN_GAP && gapOf(a) <= (a.bestId === 'fold' ? MAX_FOLD_GAP : MAX_GAP);
const kindOf = (a: Analysis) => (['fold', 'check', 'call'].includes(a.bestId) ? a.bestId : 'aggr');
/**
 * プリフロップの答えが、ふつうの定石と大きくずれていないか。この CPU は降りすぎることがあり、
 * 弱い手での 3 ベットや 4 ベットが最善と出る場面があるので、そういう問題は出さない。
 */
function sensible(s: HandState, a: Analysis): boolean {
  if (s.street > 0) return true;
  const top = a.insight.preflopTop, raises = raisesThisStreet(s);
  if (kindOf(a) === 'aggr') return a.bestId !== 'allin' && top <= (raises === 0 ? 0.25 : raises === 1 ? 0.1 : 0.03);
  if (kindOf(a) === 'fold') return top > (raises <= 1 ? 0.12 : 0.05);
  return true;
}
/** 採点の「ほぼ最善」に当てはまる手が、ほかにないか。 */
const single = (a: Analysis) => {
  const best = a.options.find((o) => o.id === a.bestId)!;
  return usable(a).every((o) => o === best || !isClose(best.ev - o.ev, best, o));
};

/** 「2.5bb にレイズ」のような文。opened は、そのストリートでもう誰かがベットしているか。 */
function phrase(e: LogEntry, opened: boolean): string {
  if (e.action.type === 'raise') return e.allIn ? ` ${fmtBb(e.action.to)} でオールイン` : opened ? ` ${fmtBb(e.action.to)} にレイズ` : ` ${fmtBb(e.action.to)} をベット`;
  return `${e.action.type === 'call' ? 'コール' : 'チェック'}${e.allIn ? '（オールイン）' : ''}`;
}

/** ここまでの流れを、ストリートごとに 1 行ずつの文にする。プリフロップで降りた人は人数だけ書く。 */
function storyOf(s: HandState): string[] {
  return STREET_NAMES.slice(0, s.street + 1).flatMap((name, street) => {
    const acts = s.log.filter((e) => e.street === street);
    const folded = acts.filter((e) => e.action.type === 'fold').length;
    let opened = street === 0; // プリフロップはブラインドがベットの代わり
    const parts = acts.filter((e) => e.action.type !== 'fold').map((e) => {
      const text = `${e.player === HERO ? 'あなた' : positionName(s, e.player)}が${phrase(e, opened)}`;
      opened ||= e.action.type === 'raise';
      return text;
    });
    if (folded) parts.push(`${folded} 人がフォールド`);
    return parts.length ? [`${name}: ${parts.join('、')}`] : [];
  });
}

function toQuestion(s: HandState, a: Analysis): DailyQuestion {
  const { summary, points } = explain(a);
  const round = (x: number) => Math.round(x * 100) / 100;
  return {
    street: s.street, holeCards: formatCards(s.holes[HERO]), board: formatCards(s.board),
    position: positionName(s, HERO), players: s.n, opponents: live(s).length - 1, stackBb: STACK,
    potBb: round(pot(s) / BB), toCallBb: round(toCall(s, HERO) / BB), story: storyOf(s),
    options: usable(a).map((o) => ({ id: o.id, label: o.label, ev: round(o.ev) })), bestId: a.bestId,
    summary, points,
  };
}

/** 1 つのプロセスで、割り当て分の問題を探す。 */
function search(seed: number, quota: number[]): DailyQuestion[] {
  const rng = mulberry32(seed);
  const found: DailyQuestion[] = [];
  const left = [...quota];
  /** 同じ答えばかりにならないように、手の種類ごとの数を数える */
  const kinds = new Map<string, number>();
  const limit = Math.ceil(quota.reduce((a, b) => a + b) * 0.3);
  for (let h = 0; left.some((n) => n > 0); h++) {
    const players = 2 + ((rng() * 5) | 0);
    let s = newHand(players, STACK, h % players, rng);
    const history: CpuDecision[] = [];
    let used = PREFLOP_TOP[classOfCards(...s.holes[HERO])] > MAX_TOP;
    while (!s.done) {
      if (s.toAct === HERO && !used && left[s.street] > 0) {
        // まず少ない回数で大まかに見て、見込みのある場面だけを詳しく計算する
        const rough = analyze(s, HERO, history, 150, h);
        if (clear(rough) && sensible(s, rough) && (kinds.get(kindOf(rough)) ?? 0) < limit) {
          const checks: Analysis[] = [];
          for (const n of [1, 2, 3, 4]) {
            const a = analyze(s, HERO, history, 3000, seed + h * 10 + n);
            if (!clear(a) || !single(a) || a.bestId !== rough.bestId) break;
            checks.push(a);
          }
          // 大きすぎるオールインの EV が一番高いと、選択肢にない手の話が解説に出るので使わない
          const a = checks[0];
          if (checks.length === 4 && !a.options.some((o) => o.oversized && o.ev > a.options.find((x) => x.id === a.bestId)!.ev)) {
            found.push(toQuestion(s, a));
            kinds.set(kindOf(a), (kinds.get(kindOf(a)) ?? 0) + 1);
            left[s.street]--;
            used = true;
          }
        }
      }
      const opts = options(s);
      const choice = sample(policy(s, opts), rng);
      if (s.toAct !== HERO) history.push({ state: s, choice });
      s = applyAction(s, opts[choice].action, rng);
    }
  }
  return found;
}

setCpuStyle('loose');
if (process.send) {
  process.once('message', (m: { seed: number; quota: number[] }) => { process.send!(search(m.seed, m.quota), () => process.exit(0)); });
} else {
  const shards = Math.max(1, Math.min(8, availableParallelism() - 3));
  const parts = await Promise.all(Array.from({ length: shards }, (_, i) => new Promise<DailyQuestion[]>((resolve, reject) => {
    const child = fork(process.argv[1], { execArgv: process.execArgv });
    child.once('message', (m) => resolve(m as DailyQuestion[]));
    child.once('exit', (code) => { if (code) reject(new Error(`問題を探すプロセスが止まりました（${code}）`)); });
    child.send({ seed: 20270101 + i * 1_000_003, quota: QUOTA.map((n) => Math.floor(n / shards) + (i < n % shards ? 1 : 0)) });
  })));
  // 同じストリートが続かないように混ぜる
  const all = parts.flat();
  const rng = mulberry32(7);
  for (let i = all.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [all[i], all[j]] = [all[j], all[i]]; }
  writeFileSync('src/data/daily.json', `[\n${all.map((q) => JSON.stringify(q)).join(',\n')}\n]\n`);
  const count = (f: (q: DailyQuestion) => string) => JSON.stringify(all.reduce<Record<string, number>>((m, q) => ({ ...m, [f(q)]: (m[f(q)] ?? 0) + 1 }), {}));
  console.log(`${all.length} 問`, count((q) => STREET_NAMES[q.street]), count((q) => q.bestId));
}
