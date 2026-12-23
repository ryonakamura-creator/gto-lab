/**
 * CPU が「降りすぎ」ていないかを、大きさ別に測る。
 *
 * CPU 同士の対戦の途中（1 対 1 になった場面）で、手番の人が各サイズのベットをしたら
 * 相手が何 % 降りるかを調べ、「どんな手でもベットするだけで得になる」境目と比べる。
 *   境目 = ベット額 /（ポット + ベット額）
 * フォールド率がこれを大きく超える場面では、勝ち目のない手のブラフが最善になってしまう。
 *
 *   npx tsx scripts/bluff-check.ts [hands=6000] [STYLE=loose|standard]
 */
import { mulberry32 } from '../src/engine/rng';
import { policy, sample, setCpuStyle, type CpuStyle } from '../src/game/cpu';
import { STREET_NAMES, applyAction, live, newHand, options, pot, raisesThisStreet, type HandState } from '../src/game/holdem';

const N = Number(process.argv[2] ?? 6000);
const rng = mulberry32(11);
setCpuStyle((process.env.STYLE ?? 'loose') as CpuStyle);

const rows = new Map<string, { n: number; fold: number; even: number; ev: number }>();
const probe = (s: HandState) => {
  const p = s.toAct, P = pot(s);
  for (const o of options(s)) {
    if (o.action.type !== 'raise') continue;
    const risk = o.action.to - s.committed[p];
    const next = applyAction(s, o.action, rng);
    if (next.done || next.toAct === p) continue;
    const opts = options(next), f = opts.findIndex((x) => x.action.type === 'fold');
    const fold = policy(next, opts)[f];
    const spot = s.street === 0 ? `${raisesThisStreet(s)} 回レイズ後` : raisesThisStreet(s) ? 'レイズ' : 'ベット';
    const key = `${s.street}|${spot}|${o.id === 'allin' ? 'オールイン' : 'それ以外'}`;
    const r = rows.get(key) ?? { n: 0, fold: 0, even: 0, ev: 0 };
    r.n++; r.fold += fold; r.even += risk / (P + risk); r.ev += (fold * P - (1 - fold) * risk) / 100;
    rows.set(key, r);
  }
};

for (let h = 0; h < N; h++) {
  let s = newHand(5, 100, h % 5, rng);
  while (!s.done) {
    if (live(s).length === 2 && (s.street > 0 || raisesThisStreet(s) > 0)) probe(s);
    const o = options(s);
    s = applyAction(s, o[sample(policy(s, o), rng)].action, rng);
  }
}
console.log('場面                                回数   降りる   境目   勝率 0% の手で打ったときの EV');
for (const [k, r] of [...rows].sort()) {
  if (r.n < 30) continue;
  const [st, spot, size] = k.split('|');
  console.log(`${STREET_NAMES[+st]} ${spot} ${size}`.padEnd(28), String(r.n).padStart(6), `${((r.fold / r.n) * 100).toFixed(0)}%`.padStart(6), `${((r.even / r.n) * 100).toFixed(0)}%`.padStart(6), `${(r.ev / r.n).toFixed(1)}bb`.padStart(8));
}
