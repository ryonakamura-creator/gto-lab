import { isExcluded, type Analysis, type Draws, type OptionEv } from './ev';

/**
 * 「なぜそれが最善なのか」を、中級者向けの日本語で説明する。
 *
 * EV の数字だけでは理由が分からないので、シミュレーションで分かった事実
 * （勝率と必要な勝率、ベットしたときに相手が降りる割合、降りなかったときの EV、
 * 今の時点で相手のレンジの何割に勝っているか、アウツ）を、ポーカーの基本の考え方
 * （バリューベット・ブラフ・ポットコントロール・主導権・ポジション）に当てはめて文章にする。
 *
 * 文章は「文字列」と「用語集へのリンク」の並びで返す（画面側で用語をリンクにする）。
 */
export type Part = string | { term: string; text: string };
export interface Explanation {
  /** 結論（最善手と、次点との差）。 */
  summary: Part[];
  /** 理由（2〜4 個。大きすぎるオールインの注意書きが付くと 1 つ増える）。 */
  points: Part[][];
}

export const HAND_NAMES_JA = ['ハイカード', 'ワンペア', 'ツーペア', 'スリーカード', 'ストレート', 'フラッシュ', 'フルハウス', 'フォーカード', 'ストレートフラッシュ'];

const pct = (x: number) => `${Math.round(x * 100)}%`;
const bb = (x: number) => `${x >= 0 ? '+' : '−'}${Math.abs(x).toFixed(2)}bb`;
const T = (term: string, text: string): Part => ({ term, text });

type Kind = 'fold' | 'check' | 'call' | 'aggr';
const kindOf = (o: OptionEv): Kind => (o.id === 'fold' ? 'fold' : o.id === 'check' ? 'check' : o.id === 'call' ? 'call' : 'aggr');
/** ベット・レイズの大きさの順番（同じ種類の選択肢同士でサイズを比べるため）。 */
const SIZE_ORDER = ['b33', 'b66', 'b100', 'open25', 'open35', 'raise3x', 'raisePot', 'allin'];

/** アウツから、残りのカードで完成する確率（フロップなら 2 枚、ターンなら 1 枚）。 */
export function drawOdds(outs: number, street: number): number {
  if (street === 1) return 1 - (1 - outs / 47) * (1 - outs / 46);
  if (street === 2) return outs / 46;
  return 0;
}

/** ストレートドローの名前。完成する数字が 1 つなら内側、5 つ離れた 2 つ（4 枚が連続している）なら両側。 */
function straightDrawName(ranks: number[]): string {
  if (ranks.length === 1) return '内側のストレートドロー（ガットショット）';
  if (ranks.length > 2) return 'ストレートドロー';
  const [lo, hi] = [...ranks].sort((x, y) => x - y);
  // A は 2 の下としても使える（2345 は A と 6 で完成する）
  return hi - lo === 5 || (hi === 12 && lo === 4) ? '両側が開いたストレートドロー' : '内側が 2 か所のストレートドロー（ダブルガットショット）';
}

/** 何が完成しそうかの名前。 */
function drawName({ straightRanks, flush, full }: Draws): string {
  const names: string[] = [];
  if (flush && straightRanks.length) names.push('フラッシュとストレートの両方のドロー（コンボドロー）');
  else if (flush) names.push('フラッシュドロー');
  else if (straightRanks.length) names.push(straightDrawName(straightRanks));
  if (full) names.push('フルハウス以上になる可能性');
  return names.join('と、');
}

export function explain(a: Analysis): Explanation {
  const ins = a.insight;
  // 大きすぎるオールインと一番乗りのリンプはおすすめの対象外なので、ほかの手との比較にも使わない（最後に注意書きだけ出す）
  const usable = a.options.filter((o) => !isExcluded(o));
  const limp = a.options.find((o) => o.openLimp);
  const byEv = [...usable].sort((x, y) => y.ev - x.ev);
  const best = a.options.find((o) => o.id === a.bestId)!;
  const second = byEv.find((o) => o.id !== best.id);
  const kind = kindOf(best);
  const aggr = usable.filter((o) => kindOf(o) === 'aggr').sort((x, y) => y.ev - x.ev);
  const bestAggr = aggr[0];
  const ahead = ins.aheadNow;
  const k = ins.opponents;
  // リバーは最後のカードなので、「次のカード」や「この先のストリート」の話はできない
  const river = ins.street === 3;

  // ---------- 結論 ----------
  const summary: Part[] = [`最善は「${best.label}」（EV ${bb(best.ev)}）。`];
  if (second) {
    const gap = best.ev - second.ev;
    summary.push(gap < 0.3
      ? `次に良い「${second.label}」との差は ${gap.toFixed(2)}bb しかなく、どちらを選んでもほぼ同じです。`
      : `次に良い「${second.label}」より ${gap.toFixed(2)}bb 得です。`);
  }

  const points: Part[][] = [];

  // ---------- 1. 今の手の状況 ----------
  if (ins.street === 0) {
    const top = Math.max(1, Math.round(ins.preflopTop * 100));
    // 上位 50% より下の手は「下位 何%」と言った方が伝わる（「上位 71%」は弱い手だと分かりにくい）
    const p: Part[] = [top <= 50
      ? `あなたの手は、169 種類の手の中で上位 ${top}% に入る強さです。`
      : `あなたの手は、169 種類の手の中で下位 ${Math.max(1, 100 - top)}% に入る弱い手です。`];
    if (ins.unopened && ins.behind > 0 && ins.preflopTop <= 0.1) {
      p.push('強い手なので、後ろに人が残っていても積極的に参加できます。');
    } else if (ins.unopened && ins.behind > 0) {
      p.push(`後ろにまだ ${ins.behind} 人いて、誰かが強い手を持っている可能性があります。`, T('position', 'ポジション'), 'が前（後ろに人が多い）ほど、参加する手を絞るのが基本です。');
    }
    points.push(p);
  } else if (ins.category !== undefined) {
    const p: Part[] = [`今の役は${HAND_NAMES_JA[ins.category]}。`];
    if (ahead !== undefined) {
      p.push('相手の', T('estimated-range', '推定レンジ'), k > 1
        ? `の手と比べると、今の時点で ${k} 人全員に勝っているのは約 ${pct(ahead)} です。`
        : `の約 ${pct(ahead)} に、今の時点で勝っています。`);
    }
    points.push(p);
    if (ins.outs >= 4 && ins.street < 3) {
      // フルハウスは、ターンで別のカードが来るとリバーの枚数が増えるので、2 枚分の式では合わない。次の 1 枚の確率を出す
      const nextOnly = ins.street === 1 && ins.draws.full > 0;
      points.push([
        `${drawName(ins.draws)}があり、完成するカード（`, T('outs', 'アウツ'),
        `）が ${ins.outs} 枚あります。${nextOnly ? '次の 1 枚で' : ins.street === 1 ? 'ターンとリバーの 2 枚で' : 'リバーで'}完成する確率は約 ${pct(nextOnly ? ins.outs / 47 : drawOdds(ins.outs, ins.street))} です。`,
      ]);
    }
  }

  // ---------- 2. 最善手の理由 ----------
  if (kind === 'fold') {
    const p: Part[] = [];
    if (limp) {
      p.push('一番乗りで参加するなら、コール（リンプ）ではなくレイズで入るのが基本です。', bestAggr ? `この手は「${bestAggr.label}」にしても EV が ${bb(bestAggr.ev)} なので、降ります。` : 'この手は、そこまで強くないので降ります。');
    } else if (a.potOdds > 0) {
      if (a.equity < a.potOdds) {
        p.push('コールに必要な勝率（', T('potodds', 'ポットオッズ'), `）は ${pct(a.potOdds)} ですが、推定レンジ相手の勝率は ${pct(a.equity)} しかありません。`);
      } else {
        p.push('推定レンジ相手の勝率は ', `${pct(a.equity)} で、コールに必要な勝率（`, T('potodds', 'ポットオッズ'), `）の ${pct(a.potOdds)} を上回っています。`);
        if (river) p.push(k > 1
          ? 'ただ、このあと別の相手がコールやレイズをしてくることもあります。そのぶんを含めると、ここで降りる方が得です。'
          : 'ただ、差はごくわずかで、コールしてもほぼ五分です。');
        else p.push('ただ、勝率だけなら足りていても、この先のストリートでさらに賭けられたときに、降りるか高いコールをするかの苦しい選択が続きます（', T('reverse-implied', 'リバースインプライドオッズ'), '）。そのぶんを含めると、ここで降りる方が得です。');
      }
    } else p.push('参加しても、この先で損をする場面の方が多くなります。');
    if (k > 1 && !limp) p.push(`相手が ${k} 人いるので、全員に勝たないとポットを取れません。`);
    points.push(p);
  } else if (kind === 'call') {
    const p: Part[] = [];
    const short = a.potOdds - a.equity;
    if (ins.street === 0 && ins.unopened) {
      // 先にリンプした人がいる場面（一番乗りのリンプは最善にならない）
      p.push('先に 1bb だけで参加した人がいるので、続いてコールすると、安くフロップを見られます。この CPU たちは参加する手が広く、レイズしても降りてくれにくいので、コールが得という結果になりました。');
    } else if (a.equity >= a.potOdds) {
      p.push(`勝率 ${pct(a.equity)} が、コールに必要な勝率 ${pct(a.potOdds)}（`, T('potodds', 'ポットオッズ'), '）を上回っているので、降りるより得です。');
    } else if (ins.outs >= 4) {
      p.push(`勝率 ${pct(a.equity)} は必要な勝率 ${pct(a.potOdds)} に届きませんが、${ins.draws.flush || ins.draws.straightRanks.length ? 'ドローが完成した' : 'フルハウス以上になった'}ときに相手からさらにチップを取れる（`, T('implied-odds', 'インプライドオッズ'), '）ので、コールが得になります。');
    } else if (river) {
      p.push(`勝率 ${pct(a.equity)} は必要な勝率 ${pct(a.potOdds)} に${short <= 0.05 ? '少し' : ''}足りませんが、${k > 1 ? 'このあと別の相手が降りる分を含めると、' : ''}シミュレーションではコールがわずかに得という結果です。`);
    } else {
      p.push(`勝率 ${pct(a.equity)} は必要な勝率 ${pct(a.potOdds)} に${short <= 0.05 ? '少し' : ''}足りませんが、${ins.street === 0 ? 'フロップで強い手やドローになったときに大きく取れる分（' : ''}`, ...(ins.street === 0 ? [T('implied-odds', 'インプライドオッズ'), '）や、'] : []), `この先チェックで安く進めたり、相手がブラフをやめて降りたりする分を含めると、コールが得になります。`);
    }
    points.push(p);
    if (bestAggr) {
      points.push([
        `レイズ（${bestAggr.label}）にすると、相手がその場で降りるのは ${pct(bestAggr.foldNow ?? 0)} だけで、降りずに続けてきたときは平均 ${bb(bestAggr.evIfContinued ?? 0)} です。`,
        `レイズすると弱い手は降り、強い手だけが残りやすいので、EV は ${bb(bestAggr.ev)} に下がります。`,
      ]);
    }
  } else if (kind === 'check') {
    const p: Part[] = [];
    if (ins.aggressorBehind) {
      p.push('前のストリートでレイズした相手（主導権を持っている人）が後ろにいます。こういう場面ではチェックして相手の', T('cbet', 'C ベット'), 'を待つのが基本で、自分から打つ', T('donk', 'ドンクベット'), 'はほとんどしません。');
    }
    if (ahead !== undefined && ahead >= 0.7 && ins.inPosition) {
      // 最後に行動するので、チェックすると相手はもうこのストリートでは打てない（チェックレイズはできない）
      p.push(river
        ? '強い手ですが、ベットしても弱い手は降り、コールやレイズをしてくるのは強い手が中心になります。チェックして、このままショーダウンで勝つ方が得です。'
        : '強い手ですが、ここでベットすると相手の弱い手は降りてしまいます。チェックして弱く見せ、次のストリートで相手に打たせたり、コールさせたりする方が多くのチップを得られます。');
    } else if (ahead !== undefined && ahead >= 0.7) {
      p.push('強い手ですが、ここでベットすると相手の弱い手は降りてしまいます。チェックして相手にベットさせ、', T('checkraise', 'チェックレイズ'), 'やコールで取る方が多くのチップを得られます。');
    } else if (ahead !== undefined && ahead >= 0.35) {
      p.push('中くらいの強さの手です。ベットすると、あなたより弱い手は降り、コールしてくるのはあなたより強い手が中心になります。チェックしてポットを大きくしすぎないこと（', T('potcontrol', 'ポットコントロール'), '）が得です。');
    } else if (river) {
      p.push(ahead !== undefined ? '負けていることが多い手です。リバーなので、もう次のカードで逆転することはありません。' : 'リバーなので、もう次のカードはありません。');
      p.push(ins.inPosition
        ? '無理にベットせず、チェックしてこのままショーダウンに進めば、追加のチップを失わずに済みます。'
        : '無理にベットせず、チェックして追加のチップを使わずにショーダウンを目指すのが得です。');
    } else if (ahead !== undefined) {
      p.push('今は負けていることが多い手です。無理にベットせず、タダで次のカードを見られるならそれで十分です。');
    } else {
      p.push('このままタダで次のカードを見られます。');
    }
    points.push(p);
    if (bestAggr) {
      const q: Part[] = [`試しに「${bestAggr.label}」と打つと、相手がその場で降りるのは ${pct(bestAggr.foldNow ?? 0)} で、続けてきたときは平均 ${bb(bestAggr.evIfContinued ?? 0)}（EV ${bb(bestAggr.ev)}）です。`];
      if (k > 1 && (ahead ?? 1) < 0.35) q.push(`相手が ${k} 人いるので、`, T('bluff', 'ブラフ'), 'で全員を降ろすのは難しくなります。');
      points.push(q);
    }
  } else {
    // ベット・レイズ・オールイン
    const p: Part[] = [];
    const fold = best.foldNow ?? 0;
    if (ins.street === 0) {
      if (ins.unopened) {
        p.push('参加するなら、コール（リンプ）ではなくレイズで入るのが基本です。主導権を取れるうえ、', `全員が降りればその場でブラインドを取れます（このシミュレーションでは ${pct(fold)}）。`);
      } else if (ins.preflopTop <= 0.06) {
        p.push('とても強い手なので、レイズし返して（', T('threebet', '3 ベット'), '）ポットを大きくするのが得です。弱い手からもコールをもらえます。');
      } else {
        p.push(`レイズし返すと相手が ${pct(fold)} 降り、続けてきても平均 ${bb(best.evIfContinued ?? 0)} です。降ろして取る分と、続けられたときの勝率の両方で得をします。`);
      }
    } else if (ahead !== undefined && ahead >= 0.5) {
      p.push(T('value-bet', 'バリューベット'), `です。相手のレンジの約 ${pct(ahead)} に今勝っているので、弱い手からコールをもらってチップを増やせます。降りずに続けてきたときも平均 ${bb(best.evIfContinued ?? 0)} です。`);
    } else if (ins.outs >= 8) {
      p.push(T('semibluff', 'セミブラフ'), `です。今は負けていることが多いものの、相手が ${pct(fold)} 降り、コールされてもアウツ ${ins.outs} 枚で逆転できます。降りてもらう分と、完成したときの分の両方で得をします。`);
    } else if (ahead !== undefined && ahead >= 0.3) {
      p.push(`相手のレンジの約 ${pct(ahead)} に勝っている、中くらいの手でのベットです。弱い手からのコール（`, T('value-bet', 'バリュー'), `）と、相手が ${pct(fold)} 降りてくれる分の両方で得をします。`);
    } else {
      p.push(T('bluff', 'ブラフ'), 'です。今は負けていることが多い手です。');
      if (best.putInBb !== undefined && ins.potBb > 0) {
        const need = best.putInBb / (ins.potBb + best.putInBb);
        p.push(`ブラフがその場で元を取るには、相手が ${pct(need)} 以上降りる必要があります（ベット額 ÷（ポット＋ベット額））。`);
        p.push(fold >= need
          ? `相手が降りるのは ${pct(fold)} なので、それだけで得になります。`
          : river ? `その場で降りるのは ${pct(fold)} ですが、コールされて勝つ場合も含めると（続けてきたときは平均 ${bb(best.evIfContinued ?? 0)}）、全体ではチェックより得です。`
          : `その場で降りるのは ${pct(fold)} ですが、降りなかったときも、この先のストリートで相手が降りる分や逆転する分を含めて平均 ${bb(best.evIfContinued ?? 0)} になるので、全体ではチェックより得です。`);
      } else {
        p.push(`相手が ${pct(fold)} の確率で降りるので、打った方が得になります。`);
      }
    }
    if (ins.street === 1 && ins.hasInitiative) {
      p.push('プリフロップでレイズしたのはあなたなので、相手から見ると強い手が多く見えます。', T('cbet', 'C ベット'), 'が通りやすい立場です。');
    }
    points.push(p);
    // サイズの選び方
    const sameFamily = aggr.filter((o) => o.id !== 'allin' || best.id === 'allin');
    const idx = (o: OptionEv) => SIZE_ORDER.indexOf(o.id);
    const bigger = sameFamily.filter((o) => idx(o) > idx(best)).sort((x, y) => y.ev - x.ev)[0];
    const smaller = sameFamily.filter((o) => idx(o) < idx(best)).sort((x, y) => y.ev - x.ev)[0];
    if (best.id === 'allin' && ins.spr < 1.5 && !river) {
      points.push([`残りスタックがポットの ${ins.spr.toFixed(1)} 倍（`, T('spr', 'SPR'), '）しかないので、小さく打っても結局最後まで賭けることになります。最初から全部賭けて、相手に降りる選択を迫る方が得です。']);
    } else if (bigger && bigger.id !== 'allin') {
      points.push([`大きく打つ（${bigger.label}）と、降りる割合は ${pct(fold)} → ${pct(bigger.foldNow ?? 0)} になりますが、続けてこられたときに失う額も増えます。今のサイズが最も効率的です（${bigger.label} の EV は ${bb(bigger.ev)}）。`]);
    } else if (smaller) {
      points.push([`小さく打つ（${smaller.label}）より ${(best.ev - smaller.ev).toFixed(2)}bb 得です。${ahead !== undefined && ahead >= 0.5 ? '勝っていることが多い手は、ポットを大きくするほど多く取れます。' : `大きく打つほど相手が降りやすくなります（${pct(smaller.foldNow ?? 0)} → ${pct(fold)}）。`}`]);
    }
  }

  // ---------- 3. ポジション（理由が少ないときに補足。リバーはこのあとの展開がないので出さない） ----------
  if (points.length < 3 && ins.street > 0 && !river && (kind === 'call' || kind === 'check')) {
    points.push(ins.inPosition
      ? ['あなたはこのあと最後に行動できる（', T('position', 'ポジション'), 'がある）ので、相手の行動を見てから次の判断ができます。']
      : ['あなたは先に行動する（', T('position', 'ポジション'), 'がない）ので、大きなポットを作ると不利になりやすい立場です。']);
  }

  const shown = points.slice(0, 4);
  const jam = a.options.find((o) => o.oversized);
  if (jam && jam.ev > best.ev) {
    shown.push([`「${jam.label}」の EV は ${bb(jam.ev)} と高く出ていますが、おすすめからは外しています。この CPU が大きすぎるベットに降りやすいためで、人が相手だと強い手にだけコールされ、大きく失いやすい打ち方です。`]);
  }
  if (limp && limp.ev > best.ev) {
    shown.push([`「${limp.label}」（リンプ）の EV は ${bb(limp.ev)} と高く出ていますが、おすすめからは外しています。この CPU がリンプをあまりとがめないためで、強い相手には弱い手だと狙われやすい打ち方です。`]);
  }
  return { summary, points: shown };
}

/** 画面以外（テストなど）で使う、文章だけにした版。 */
export const toPlainText = (parts: Part[]): string => parts.map((p) => (typeof p === 'string' ? p : p.text)).join('');
