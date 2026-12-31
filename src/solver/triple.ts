import { evaluate } from '../engine/evaluator';
import { CLASS_COMBOS } from '../engine/range';
import { mulberry32 } from '../engine/rng';
import { N } from './pushfold';

/**
 * 3 人で最後まで見たときの取り分の表（手札の種類 169 × 169 × 169）。
 *
 * 全部を数え上げると重すぎるので、組ごとに決まった回数だけカードを配って平均する。1 組だけを見ると数 % ぶれるが、
 * 使うときは相手のレンジ全体（何百組）で平均するので、ぶれはほとんど消える。
 * hero[j][k][h] = 相手が j と k のときの h の取り分。
 */
export interface TripleTable { hero: Float32Array }

/** 3 つの手札の取り分。同じカードを使うしかない組は null。 */
export function tripleShare(a: number, b: number, c: number, deals: number, random: () => number): [number, number, number] | null {
  const pick = <T,>(xs: readonly T[]) => xs[Math.floor(random() * xs.length)];
  const won = [0, 0, 0];
  let done = 0;
  const used = new Uint8Array(52), hands = [a, b, c].map(() => [0, 0, 0, 0, 0, 0, 0]);
  for (let tries = 0; done < deals && tries < deals * 20 + 200; tries++) {
    used.fill(0);
    let ok = true;
    [a, b, c].forEach((cls, i) => {
      const [x, y] = pick(CLASS_COMBOS[cls]);
      if (used[x] || used[y]) ok = false;
      used[x] = used[y] = 1;
      hands[i][0] = x; hands[i][1] = y;
    });
    if (!ok) continue;
    for (let n = 2; n < 7;) {
      const card = Math.floor(random() * 52);
      if (used[card]) continue;
      used[card] = 1;
      hands[0][n] = hands[1][n] = hands[2][n] = card;
      n++;
    }
    const s = hands.map((h) => evaluate(h)), top = Math.max(...s), ties = s.filter((x) => x === top).length;
    s.forEach((x, i) => { if (x === top) won[i] += 1 / ties; });
    done++;
  }
  return done ? [won[0] / done, won[1] / done, won[2] / done] : null;
}

/** 表を作る。part / parts で、最初の手札を分けて別々に計算できる（残りは 0 のまま。足し合わせると完成する）。 */
export function tripleTable(deals: number, part = 0, parts = 1): TripleTable {
  const hero = new Float32Array(N ** 3);
  for (let a = part; a < N; a += parts) {
    const random = mulberry32(a + 1);
    for (let b = a; b < N; b++) for (let c = b; c < N; c++) {
      const s = tripleShare(a, b, c, deals, random) ?? [1 / 3, 1 / 3, 1 / 3], x = [a, b, c];
      for (const [h, j, k] of [[0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]]) hero[(x[j] * N + x[k]) * N + x[h]] = s[h];
    }
  }
  return { hero };
}
