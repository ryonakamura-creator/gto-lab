import { COMBO_CARDS, rankOf } from '../../engine/cards';
import { categoryOf, evaluate } from '../../engine/evaluator';
import { COMBO_CLASS, HAND_CLASSES } from '../../engine/range';
import { handOf, type Question } from './drill';
import { actionLabel, bb, classCells, gradeChoice } from './model';

/** 答えた後に出す解説。言えるのは計算した事実と、カードの組み合わせで決まる確率だけで、推測は書かない。 */
export interface Note { head: string; lines: string[] }

const pct = (x: number) => (x > 0 && x < 0.01 ? '1% 未満' : `${Math.round(x * 100)}%`);
const CATEGORY = ['役なし（ハイカード）', 'ワンペア', 'ツーペア', 'スリーカード', 'ストレート', 'フラッシュ', 'フルハウス', 'フォーカード', 'ストレートフラッシュ'];

export function explain(q: Question, choice: number): Note[] {
  const { bestId } = gradeChoice(handOf(q), 0, q.view.pot);
  const notes = q.pre
    ? [answerNote(q, choice, bestId), handNote(q), q.kind === 'open' ? behindNote(q) : foeNote(q), shoveNote(q, bestId), rangeNote(q)]
    : [answerNote(q, choice, bestId), madeNote(q), oddsNote(q, bestId), betNote(q, bestId), rangeNote(q)];
  return notes.filter((n) => n.lines.length > 0);
}

/** 答えの割合と、選んだ手との差 */
function answerNote(q: Question, choice: number, bestId: number): Note {
  const { view } = q, { freq, ev } = handOf(q), best = view.actions[bestId], mine = view.actions[choice], lines: string[] = [];
  const mix = view.actions.map((a, i) => ({ a, f: freq[i] })).filter((x) => x.f >= 0.005).sort((x, y) => y.f - x.f);
  lines.push(`この手札で GTO が選ぶのは、${mix.map(({ a, f }) => `${actionLabel(a)} ${pct(f)}`).join('、')} です。`);
  if (Math.max(...freq) < 0.85) lines.push('1 つに決めずに混ぜて打つのは、毎回同じ手を選ぶと相手に読まれるからです。');
  const base = view.actions.findIndex((a) => a.kind === (view.toCall > 0 || q.kind === 'open' && q.pre ? 'fold' : 'check'));
  if (base >= 0 && base !== bestId && Number.isFinite(ev[base]) && ev[bestId] - ev[base] >= 0.05) lines.push(`「${actionLabel(best)}」は、「${actionLabel(view.actions[base])}」より平均で ${bb(ev[bestId] - ev[base])} 得です。`);
  const loss = ev[bestId] - ev[choice];
  if (choice !== bestId && !mine.off && loss >= 0.005) lines.push(`あなたの「${actionLabel(mine)}」を GTO が選ぶのは ${pct(freq[choice])}。一番いい手との差は 1 回で ${loss.toFixed(2)}bb、同じ場面を 100 回打つと約 ${bb(loss * 100)} の差になります。`);
  return { head: '答え', lines };
}

/** プリフロップ: 手札の種類と、この場面の手札の中での順位 */
function handNote(q: Question): Note {
  const { view } = q, c = HAND_CLASSES[COMBO_CLASS[q.combo]], lines: string[] = [];
  if (c.label.includes('T')) lines.push('T は 10 のことです。');
  lines.push(c.kind === 'pair' ? 'ペアは、もう 1 枚同じ数字が出ればスリーカードです。フロップの 3 枚で出るのは約 12%（8 回に 1 回）です。'
    : `${c.kind === 'suited' ? '同じマークの 2 枚' : 'マークの違う 2 枚'}です。フロップで手札の数字とペア以上になるのは約 3 回に 1 回${c.kind === 'suited' ? 'で、あと 1 枚でフラッシュという形にも約 11% でなります' : 'です'}。${c.kind === 'suited' ? '' : 'フラッシュを作りにくい分、同じ数字で同じマークの 2 枚より弱くなります。'}`);
  // 参加したときの EV が高い順に並べた順位
  const idle = (i: number) => view.actions[i].kind === 'fold' || view.actions[i].kind === 'check';
  const worth = (ev: number[]) => Math.max(...ev.filter((e, i) => !idle(i) && Number.isFinite(e)));
  const mine = worth(handOf(q).ev);
  let all = 0, above = 0, played = 0;
  for (const h of view.hands) {
    all += h.weight;
    if (worth(h.ev) > mine + 1e-9) above += h.weight;
    played += h.weight * h.freq.reduce((s, f, i) => s + (idle(i) ? 0 : f), 0);
  }
  if (handOf(q).weight > 0 && view.actions.some((a) => a.kind === 'fold' && !a.off)) lines.push(`この場面に来る手札を、参加したときの EV が高い順に並べると、${c.label} は上から約 ${pct(Math.max(0.01, above / all))} のところです。GTO が参加するのは、全体の ${pct(played / all)} です。`);
  return { head: `あなたの手札（${c.label}）`, lines };
}

/** プリフロップ: 自分から仕掛ける場面の、後ろの人数 */
function behindNote(q: Question): Note {
  const n = q.behind, me = q.seats.findIndex((s) => s.hero), names = q.seats.slice(me + 1).map((s) => s.name), lines: string[] = [];
  lines.push(`まだ行動していないのは、${names.join('・')} の ${n} 人です。${n >= 4 ? '人数が多いほど、誰かが強い手を持っている確率が上がるので、強い手だけで参加します。' : n <= 2 ? '人数が少ないほど、全員が降りやすいので、広い手札で仕掛けられます。' : '席が後ろになるほど、参加できる手札は広がります。'}`);
  if (q.place === 'SB') lines.push('BB と 2 人でフロップへ進むと、SB はいつも先に動きます。相手の動きを見る前に決めるので、不利な席です。');
  else lines.push(q.place === 'BTN' ? 'BTN は、フロップから先でいつも最後に動けます。相手の動きを見てから決められる、一番有利な席です。' : 'SB と BB にコールされたときは、フロップから先で、あなたの方が後に動けます。後ろの席の人にコールされると、先に動くことになります。');
  const { view } = q, { bestId } = gradeChoice(handOf(q), 0, view.pot), ev = handOf(q).ev;
  if (view.actions[bestId].kind === 'call') lines.push(`レイズせずに 1bb だけで入る「リンプ」です。BB にレイズされても、失う額が小さくすみます。レイズより ${bb(ev[bestId] - ev[view.actions.findIndex((a) => a.kind === 'raise' && !a.allIn)])} 得です。`);
  return { head: `あなたの席（${q.place}）`, lines };
}

/** プリフロップ: 仕掛けてきた人の手札の広さ、勝率、コールの計算、位置 */
function foeNote(q: Question): Note {
  const { view, facts, foe } = q, { bestId } = gradeChoice(handOf(q), 0, view.pot), best = view.actions[bestId], lines: string[] = [];
  const enough = facts.equity >= facts.need, allIn = view.actions.some((a) => a.kind === 'call' && a.allIn);
  if (foe) lines.push(`${foe.name} が「${foe.act}」まで進むのは、GTO では全部の手札のうち ${pct(foe.share)} です。${foe.share < 0.1 ? 'とても強い手に絞られています。' : foe.share > 0.35 ? '弱い手も多く混ざっています。' : ''}`);
  // オールインに答えるときの相手は、オールインした人だけ（先にレイズしてまだ答えていない人は数えない）
  const foes = q.seats.filter((x) => !x.hero && !x.folded && x.act && x.bet === view.street[1]).length;
  lines.push(`${foes > 1 ? `相手が ${foes} 人いるので、全員に勝つ必要があります。` : ''}相手のその手札に対する、あなたの勝率は ${pct(facts.equity)} です。`);
  if (view.toCall) {
    const near = Math.abs(facts.equity - facts.need) < 0.01, gain = handOf(q).ev[view.actions.findIndex((a) => a.kind === 'call')];
    lines.push(pricing(q), near ? '勝率は、必要な分とほぼ同じ境目です。' : enough ? '勝率は足りています。' : '勝率だけなら足りません。');
    // フロップへ進むコールは、勝率どおりには取れない。見積もった EV と食い違うときに、その理由を書く
    if (!allIn && Math.abs(gain) < 0.05) lines.push('その後の打ち合いまで見積もると、コールと降りるのはほぼ同じです。');
    else if (!allIn && gain > 0 && (near || !enough)) lines.push('それでも、良い役ができたときに多く取れる分まで見積もると、コールは得です。');
    else if (!allIn && gain < 0 && (near || enough)) lines.push('ただ、途中で降ろされることもあり、最後まで勝率どおりには取れません。そこまで見積もると、コールは損です。');
  }
  if (foe && !allIn) lines.push(foe.after ? `フロップから先は、${foe.name} が先に動き、あなたは後から決められます。` : `フロップから先は、あなたが ${foe.name} より先に動きます。相手の動きを見られない分、不利です。`);
  if (best.kind === 'check') lines.push('BB はもう 1bb を払っているので、ただでフロップを見られます。無理にポットを大きくしない方が得です。');
  if (best.kind === 'raise' && !best.allIn) {
    const call = view.actions.findIndex((a) => a.kind === 'call'), more = call >= 0 ? handOf(q).ev[bestId] - handOf(q).ev[call] : 0;
    if (more >= 0.05) lines.push(`コールで受けるより、${best.name}で返す方が ${bb(more)} 得です。`);
  }
  return { head: foe ? `相手（${foe.name}）とコールの計算` : '相手とコールの計算', lines };
}

const pricing = (q: Question) => {
  const { toCall, pot } = q.view;
  return `コールに ${bb(toCall)} 払うと、ポットは合わせて ${bb(pot + toCall)}。${bb(toCall)} ÷ ${bb(pot + toCall)} で、${pct(q.facts.need)} より多く勝てれば元が取れます。`;
};
/** 降りてもらえないと必ず負けるとしたとき、何 % 降りれば元が取れるか */
const breakEven = (q: Question, to: number) => { const risk = to - q.view.street[0]; return risk / (risk + q.view.pot); };

/** プリフロップ: オールインしたらどうなるか */
function shoveNote(q: Question, bestId: number): Note {
  const { view, facts } = q, ev = handOf(q).ev, i = view.actions.findIndex((a) => a.kind === 'raise' && a.allIn), s = i >= 0 ? facts.bets[i] : null, lines: string[] = [];
  if (!s) return { head: '', lines };
  if (view.hands.every((h) => h.freq[i] === 0)) {
    if (bestId !== i) lines.push(`この場面の GTO は、どの手札でもオールインをほぼ使いません。この手札では「${actionLabel(view.actions[bestId])}」より ${bb(ev[bestId] - ev[i])} 損です。`);
  } else {
    lines.push(`オールインすると、全員が降りる確率は ${pct(s.folds)}。コールされたときの勝率は ${pct(s.called)} です。`);
    lines.push(`コールされたら必ず負けるとしても、${pct(breakEven(q, view.actions[i].to))} 降りてくれれば元が取れます。`);
    if (bestId === i) lines.push(s.called >= 0.5 ? 'コールされても半分以上勝てる、強い手のオールインです。' : '降ろして取れる分が大きく、コールされても逆転の目があります。');
    else if (ev[bestId] - ev[i] >= 0.05) lines.push(`それでも、「${actionLabel(view.actions[bestId])}」の方が ${bb(ev[bestId] - ev[i])} 得です。`);
  }
  return { head: 'もしオールインなら', lines };
}

/** この場面全体の割合と、似た手札の境目 */
function rangeNote(q: Question): Note {
  const { view } = q, all = view.hands.reduce((s, h) => s + h.weight, 0), lines: string[] = [];
  const share = view.actions.map((a, i) => ({ a, f: view.hands.reduce((s, h) => s + h.weight * h.freq[i], 0) / all })).filter((x) => x.f >= 0.005);
  lines.push(`この場面に来る手札全体では、${share.map(({ a, f }) => `${actionLabel(a)} ${pct(f)}`).join('、')} です。`);
  if (q.pre) {
    const c = HAND_CLASSES[COMBO_CLASS[q.combo]], cells = classCells(view);
    const family = HAND_CLASSES.filter((h) => h.kind === c.kind && (c.kind === 'pair' || h.hi === c.hi)).sort((x, y) => y.lo - x.lo);
    // 強い順に見て、一番多く選ぶ手が同じ間はまとめる
    const runs: { from: string; to: string; act: number }[] = [];
    for (const h of family) {
      const cell = cells[h.index];
      if (!cell) continue;
      const act = cell.freq.indexOf(Math.max(...cell.freq)), last = runs.at(-1);
      if (last?.act === act) last.to = h.label; else runs.push({ from: h.label, to: h.label, act });
    }
    const name = c.kind === 'pair' ? 'ペア' : `${HAND_CLASSES[c.index].label[0]} と何か（${c.kind === 'suited' ? '同じマーク' : '違うマーク'}）`;
    if (runs.length) lines.push(`${name}では、${runs.map((r) => `${r.from === r.to ? r.from : `${r.from}〜${r.to}`} は${actionLabel(view.actions[r.act]).replace(/ .*/, '')}`).join('、')}を一番多く選びます。`);
  }
  return { head: q.pre ? `${q.place} の基準` : 'この場面全体の打ち方', lines };
}

/** ターン・リバー: 今の役 */
function madeNote(q: Question): Note {
  const { board } = q.view, mine = COMBO_CARDS[q.combo], made = categoryOf(evaluate([...mine, ...board])), lines: string[] = [];
  const ranks = board.map(rankOf), paired = new Set(ranks).size < ranks.length;
  const shared = board.length === 5 ? made > 0 && categoryOf(evaluate(board)) === made : made === 1 && paired;
  const top = Math.max(...ranks), own = mine.map(rankOf);
  const detail = made !== 1 || paired ? '' : own[0] === own[1] ? (own[0] > top ? '（ボードのどのカードより強いペア）' : '（手札のペア）') : own.includes(top) ? '（ボードで一番強いカードとのペア）' : '（ボードの一番強いカードより下のペア）';
  lines.push(`いまの役は「${CATEGORY[made]}」${detail}です。${shared ? 'ボードだけでも同じ種類の役ができているので、相手も同じ役以上を持っています。' : ''}`);
  return { head: 'あなたの手札', lines };
}

/** ターン・リバー: 勝率と、コールに必要な勝率 */
function oddsNote(q: Question, bestId: number): Note {
  const { view, facts } = q, river = view.board.length === 5, best = view.actions[bestId], lines: string[] = [];
  lines.push(`ここまで来る相手の手札に対する、あなたの${river ? '勝率' : '最後まで見たときの勝率'}は ${pct(facts.equity)} です。`);
  if (view.toCall > 0) {
    const enough = facts.equity >= facts.need;
    lines.push(pricing(q), `勝率だけなら${enough ? '足りています' : '足りません'}。`);
    if ((best.kind === 'call' && !enough) || (best.kind === 'fold' && enough)) lines.push(river ? 'ほぼ境目なので、計算の誤差で前後する場面です。' : `それでも、リバーでの駆け引きまで含めて計算すると、${best.kind === 'call' ? 'コールの' : '降りる'}方が得です。`);
  }
  return { head: view.toCall > 0 ? '勝率とコールの計算' : '勝率', lines };
}

/** ターン・リバー: 賭けたらどうなるか。賭けない方がいいときは、一番ましな賭け方と比べる */
function betNote(q: Question, bestId: number): Note {
  const { view, facts } = q, ev = handOf(q).ev, river = view.board.length === 5, win = river ? '勝率' : '最後まで見たときの勝率', lines: string[] = [];
  const some = facts.bets.flatMap((b, i) => (b ? [{ ...b, i }] : [])).sort((a, b) => ev[b.i] - ev[a.i]);
  const b = some.find((x) => x.i === bestId) ?? some[0];
  if (!b) return { head: '', lines };
  const a = view.actions[b.i], name = actionLabel(a);
  lines.push(`「${name}」にすると、相手の ${pct(b.folds)} が降ります。降りなかった相手への${win}は ${pct(b.called)} です。`);
  lines.push(`降りなかったら必ず負けるとしても、${pct(breakEven(q, a.to))} 降りてくれれば元が取れます。`);
  if (b.i === bestId) lines.push(b.called >= 0.5 ? '続けてきた相手にも半分以上勝つので、強い手でチップを増やす「バリューベット」です。' : river ? '続けてきた相手には負けることが多いので、降ろして取る「ブラフ」です。' : '続けてきた相手には負けることが多いものの、降ろして取れるうえに、リバーで逆転もある「セミブラフ」に近い手です。');
  else { const less = ev[bestId] - ev[b.i]; lines.push(less < 0.02 * view.pot ? `「${actionLabel(view.actions[bestId])}」と、EV はほとんど変わりません。` : `「${actionLabel(view.actions[bestId])}」の方が ${bb(less)} 得です。`); }
  return { head: b.i === bestId ? '賭ける理由' : 'もし賭けるなら', lines };
}
