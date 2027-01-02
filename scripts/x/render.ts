/**
 * X に出す問題の画像を作る（手元で 1 回だけ動かして、できた画像をコミットする）。
 *   npx tsx scripts/x/render.ts <出力先>    HTML を出力する。1600×900 で撮って、scripts/x/images/x1.jpg … に置く
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { QUESTIONS, optionsOf, type Question } from './posts';

const dir = process.argv[2];
const ME = '<b class="me">自分</b>', FOE = '<b class="foe">相手</b>';
const SUIT: Record<string, string> = { s: '♠', h: '♥', d: '♦', c: '♣' };
const cards = (s: string) => `<div class="cs">${s.match(/../g)!.map((c) => `<div class="c ${'hd'.includes(c[1]) ? 'red' : ''}"><i>${c[0] === 'T' ? 10 : c[0]}</i><u>${SUIT[c[1]]}</u></div>`).join('')}</div>`;
const CSS = `*{box-sizing:border-box;margin:0}html,body{width:1600px;height:900px;overflow:hidden}body{font-family:"Noto Sans JP","Yu Gothic UI",sans-serif;font-weight:700;color:#f3efe4;background:radial-gradient(ellipse at 50% 42%,#1b5443 0%,#113c30 52%,#0a261f 100%);padding:48px 72px 0;border:16px solid #2c1e16;outline:2px solid rgba(191,163,106,.7);outline-offset:-18px;position:relative}
.top{display:flex;align-items:center;gap:28px;height:96px}.pill{background:#bfa36a;color:#1a140c;border-radius:12px;padding:8px 24px;font-size:38px;font-weight:900;white-space:nowrap}h1{font-size:64px;font-weight:900;white-space:nowrap}
.cs{display:flex;gap:14px}.c{width:118px;height:164px;border-radius:12px;background:linear-gradient(160deg,#fffdf8,#f1ebdd);color:#1c1b1a;box-shadow:inset 0 0 0 2px rgba(120,98,58,.35),0 8px 18px rgba(0,0,0,.4);position:relative;font-family:"Palatino Linotype",serif}.c i{position:absolute;left:12px;top:8px;font-style:normal;font-size:60px;line-height:1;letter-spacing:-.05em;font-variant-numeric:lining-nums}.c u{position:absolute;right:10px;bottom:6px;text-decoration:none;font-size:74px;line-height:1;font-family:"Segoe UI Symbol"}.red{color:#a8232b}
.lab{font-size:30px;color:#cfc4a6;margin:0 0 10px}.me{color:#8fd0ff}.foe{color:#ffb27d}
.main{display:flex;gap:64px;margin-top:22px;height:484px}.l{width:650px}.r{flex:1}.r .st{font-size:25px;color:#cfc4a6;margin-top:13px}.r .tx{font-size:34px}.box{margin-top:24px;border:3px solid #bfa36a;border-radius:16px;background:rgba(4,14,11,.5);padding:15px 20px;font-size:32px;white-space:nowrap}
.pre .cs{margin-top:34px;gap:22px}.pre .c{width:212px;height:296px;border-radius:20px}.pre .c i{font-size:108px;left:20px;top:16px}.pre .c u{font-size:132px;right:18px;bottom:12px}
.op{display:flex;gap:24px;margin-top:16px}.op div{flex:1;text-align:center;border-radius:16px;background:rgba(4,14,11,.55);border:2px solid rgba(191,163,106,.55);padding:16px 0;font-size:42px;font-weight:900;white-space:nowrap}.op.n4 div{font-size:34px}em{font-style:normal;color:#e3c27a;margin-right:14px}
.ft{position:absolute;left:72px;right:72px;bottom:28px;display:flex;justify-content:space-between;align-items:center;font-size:34px;font-weight:900}.ft span{font-size:22px;font-weight:500;color:#cfc4a6}`;

const bb = (x: number) => `${Math.round(x * 10) / 10}bb`;
const act = (s: string) => s.replace(/^(レイズ|ベット|3ベット) (.+)$/, '$2 $1');

/** 右側に並べる、ここまでの流れ */
function story(q: Question): [string, string][] {
  const hero = q.place.split('（')[0], who = (name: string) => (name === hero ? ME : FOE);
  if (q.board) {
    const names = q.scene.match(/BTN|BB|CO/g)!, river = q.board.length === 10;
    const pre = q.scene.includes('3ベット') ? `${who(names[0])}が3ベット、${who(names[1])}がコール` : `${who(names[0])}が 2.5bb にレイズ、${who(names[1])}がコール`;
    return [['プリフロップ', pre], [river ? 'フロップ・ターン' : 'フロップ', '2人ともチェック']];
  }
  const acted = q.steps.filter(([, a]) => a !== 'フォールド');
  const lines: [string, string][] = acted.map(([name, a]) => [name === hero ? `${name}（自分）` : name, act(a)]);
  return [...lines, ['ほかの人', acted.length ? 'ここまで全員フォールド' : q.steps.length ? '前の席は全員フォールド' : '自分が最初に行動する'],
    ...(q.behind && !acted.some(([n]) => n === hero) ? [['後ろに残っている人', `${q.behind}人`] as [string, string]] : [])];
}
function box(q: Question): string {
  if (!q.board) return q.call > 0 && q.steps.some(([, a]) => a !== 'フォールド') ? `ポット ${bb(q.pot)}。コールはあと ${bb(q.call)}` : `ポット ${bb(q.pot)}（ブラインドとアンティ）`;
  const street = q.board.length === 10 ? 'リバー' : 'ターン', last = q.steps.at(-1);
  if (q.call > 0) return `${street}。ポット ${bb(q.pot - q.call)} に、${FOE}が ${bb(q.call)} ベット`;
  return `${street}。ポット ${bb(q.pot)}。${last ? `${FOE}はチェック` : '自分が先に動く'}`;
}

mkdirSync(dir, { recursive: true });
QUESTIONS.forEach((q, i) => {
  const options = optionsOf(q), where = q.place.replace('（先に行動）', '・先に行動').replace('（後で行動）', '・後から行動');
  writeFileSync(`${dir}/x${i + 1}.html`, `<!doctype html><meta charset="utf-8"><style>${CSS}</style><body class="${q.board ? '' : 'pre'}"><div class="top"><span class="pill">今日の1問</span><h1>${q.title}</h1></div><div class="main"><div class="l">${q.board ? `<p class="lab">場のカード</p>${cards(q.board)}<p class="lab" style="margin-top:28px">自分の手札</p>` : '<p class="lab">自分の手札</p>'}${cards(q.hand)}</div><div class="r"><p class="lab" style="margin:0">自分は ${where}・${q.board ? '' : '8人テーブル・'}100bb</p>${story(q).map(([a, b]) => `<p class="st">${a}</p><p class="tx">${b}</p>`).join('')}<div class="box">${box(q)}</div></div></div><div class="op n${options.length}">${options.map((o) => `<div><em>${o.mark}</em>${o.label}</div>`).join('')}</div><div class="ft">♠ GTO Lab<span>bb = ビッグブラインド何個分か${q.board ? '' : '（BBアンティ 1bb）'}</span></div>`);
});
