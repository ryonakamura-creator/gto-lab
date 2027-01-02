/**
 * X に出す問題の候補を作る。答えと数字は、アプリの問題ドリルと同じ計算で出す。
 *   npx tsx scripts/x/candidates.ts <pre|4|5> <種> <数>
 */
import { mulberry32 } from '../../src/engine/rng';
import { formatCards } from '../../src/engine/cards';
import { COMBO_CARDS } from '../../src/engine/cards';
import { PostflopSolver } from '../../src/solver/postflop';
import { DEFAULTS, handOf, questions, type DrillSolver } from '../../src/ui/postflop/drill';
import { actionLabel } from '../../src/ui/postflop/model';

const [kind, seed, count] = [process.argv[2], Number(process.argv[3]), Number(process.argv[4])];
let s: PostflopSolver;
const solver: DrillSolver = {
  // 画面より細かく解く（投稿は直せないので、誤差を小さくする）
  postflop: async (config) => { s = new PostflopSolver(config); s.solve(config.board.length === 5 ? 2000 : 300, config.board.length === 5 ? 0.0005 : 0.002); },
  postflopView: async (path) => s.view(path),
  postflopFacts: async (path, combo) => s.facts(path, combo),
};
const round = (x: number) => (Number.isFinite(x) ? Math.round(x * 1000) / 1000 : null);
let made = 0, tries = 0;
for await (const q of questions(solver, { ...DEFAULTS, street: kind === 'pre' ? 0 : (Number(kind) as 4 | 5), stack: 100 }, mulberry32(seed))) {
  if (++tries > count * 40) break;
  const h = handOf(q), ev = [...h.ev], best = ev.indexOf(Math.max(...ev.filter(Number.isFinite)));
  const second = Math.max(...ev.filter((e, i) => i !== best && Number.isFinite(e) && !q.view.actions[i].off));
  // 答えが 1 つに決まる問題だけにする（混ぜて打つ手札や、僅差の問題は「どちらでもいい」になるため）
  if (h.freq[best] < 0.95 || ev[best] - second < 0.2 || q.view.actions[best].off) continue;
  if (q.pre && q.kind === 'open' && q.view.actions[best].kind === 'call') continue;
  console.log(JSON.stringify({
    kind, hand: formatCards([...COMBO_CARDS[q.combo]]), board: formatCards(q.view.board), place: q.place, scene: q.scene, story: q.story,
    steps: q.steps.map((x) => [q.seats[x.seat].name, x.act]), pot: round(q.view.pot), call: round(q.view.toCall), behind: q.behind, foe: q.foe,
    options: q.view.actions.map((a, i) => ({ label: actionLabel(a), kind: a.kind, allIn: a.allIn, off: a.off, freq: round(h.freq[i]), loss: round(ev[best] - ev[i]) })), best,
    equity: round(q.facts.equity), need: round(q.facts.need), bets: q.facts.bets,
  }));
  if (++made >= count) break;
}
