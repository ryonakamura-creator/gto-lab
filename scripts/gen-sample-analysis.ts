/**
 * 成績分析の「サンプル」のデータ（src/data/sample-analysis.json）を作る。
 *
 * 数字を手で作らず、アプリと同じ流れで生成する:
 *   1. クセのある自動プレイヤーが CPU と対戦し、判断ごとに本物の EV 計算（analyze）で評価する
 *   2. 手元の Rails API に保存し、本物の集計（/api/stats と /api/reviews）の応答をそのまま保存する
 *
 *   docker compose up -d
 *   npx tsx scripts/gen-sample-analysis.ts [hands=150]
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { mulberry32 } from '../src/engine/rng';
import { policy, sample, setCpuStyle, type CpuStyle } from '../src/game/cpu';
import { analyze, type CpuDecision } from '../src/game/ev';
import { BB, applyAction, live, newHand, options, positionName, pot, raisesThisStreet, toCall } from '../src/game/holdem';
import { HERO, rolloutsFor, toHandDto, type Decision } from '../src/ui/play/model';

const API = process.env.API ?? 'http://localhost:3000/api';
const HANDS = Number(process.argv[2] ?? 150);
const PLAYERS = 5, STACK = 100;
const rng = mulberry32(20261223);
const STYLE = (process.env.STYLE ?? 'loose') as CpuStyle;
setCpuStyle(STYLE);

/** 初〜中級者にありがちな「降りずにコールしすぎる」クセ。7 割は最善手、残りはコール（なければチェック）を選ぶ。 */
function choose(a: ReturnType<typeof analyze>): string {
  if (rng() < 0.7) return a.bestId;
  const other = a.options.filter((o) => o.id !== a.bestId && o.id !== 'allin');
  const habit = other.find((o) => o.id === 'call') ?? other.find((o) => o.id === 'check');
  return (habit ?? other[Math.floor(rng() * other.length)])?.id ?? a.bestId;
}

async function api<T>(method: string, path: string, body?: unknown, token = ''): Promise<T> {
  const res = await fetch(API + path, { method, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: body ? JSON.stringify(body) : undefined });
  if (!res.ok) throw new Error(`${method} ${path}: ${res.status} ${await res.text()}`);
  return res.json() as Promise<T>;
}

const hands: ReturnType<typeof toHandDto>[] = [];
for (let h = 0; h < HANDS; h++) {
  let s = newHand(PLAYERS, STACK, h % PLAYERS, rng);
  const history: CpuDecision[] = [], decisions: Decision[] = [];
  while (!s.done) {
    const opts = options(s);
    if (s.toAct !== HERO) {
      const choice = sample(policy(s, opts), rng);
      history.push({ state: s, choice });
      s = applyAction(s, opts[choice].action, rng);
      continue;
    }
    const analysis = analyze(s, HERO, history, rolloutsFor(live(s).length - 1), (h * 31 + s.log.length) >>> 0);
    const chosenId = choose(analysis);
    const opt = opts.find((o) => o.id === chosenId)!;
    decisions.push({
      street: s.street, board: [...s.board], chosenId: opt.id, chosenLabel: opt.label, potBb: pot(s) / BB, toCallBb: toCall(s, HERO) / BB,
      playersInHand: live(s).length, position: positionName(s, HERO), raisesBefore: raisesThisStreet(s), analysis,
    });
    s = applyAction(s, opt.action, rng);
  }
  hands.push(toHandDto(s, decisions, STACK, s.stacks[HERO] / BB - STACK));
}

// 計算には数分かかるので、先に全部計算してから、まとめて保存する（途中で接続が切れないように）
const { token } = await api<{ token: string }>('POST', '/signup', { user: { email: `sample-${Date.now()}@example.com`, name: 'サンプル', password: crypto.randomUUID() } });
for (const hand of hands) await api('POST', '/hands', { hand }, token);

const stats = await api('GET', '/stats', undefined, token);
const reviews = await api('GET', '/reviews', undefined, token);
mkdirSync('src/data', { recursive: true });
writeFileSync(process.env.OUT ?? 'src/data/sample-analysis.json', JSON.stringify({ stats, reviews }, null, 1) + '\n');
console.log(JSON.stringify(stats, null, 1));
