import questions from './questions.json';

/** X に 1 日 1 件ずつ、上から順に出す投稿。答えは次の投稿に入れる（引用の投稿は、API の通常プランではできないため）。 */
export interface Post { text: string; /** scripts/x/images か public/social の画像 */ image: string; alt: string }
export interface Question {
  kind: string; title: string; hand: string; board: string; place: string; scene: string; steps: string[][]; pot: number; call: number; behind: number; equity: number; need: number; best: number;
  /** ベットしたときに、降りる割合と、コールされたときの勝率 */
  bets: ({ folds: number; called: number } | null)[];
  options: { label: string; kind: string; allIn: boolean; freq: number; loss: number }[];
}

export const APP_URL = 'https://ryonakamura-creator.github.io/gto-lab/';
const TAG = '#ポーカー';
export const QUESTIONS = questions as unknown as Question[];

const pct = (x: number) => `約${Math.round(x * 100)}%`;
const lossOf = (q: Question, label: string) => `${q.options.find((o) => o.label.startsWith(label))!.loss.toFixed(1)}bb`;
const short = (label: string) => label.replace(/ (?=\d)/, '').replace('100bb', '').replace(/^ベット(.+bb)$/, '$1ベット').replace(/^(レイズ|3ベット|4ベット)(.+bb)$/, '$2に$1');
export const optionsOf = (q: Question) => q.options.map((o, i) => ({ mark: 'ABCD'[i], label: short(o.label) }));
export const suits = (s: string) => (s.match(/../g) ?? []).map((c) => `${c[0] === 'T' ? '10' : c[0]}${{ s: '♠', h: '♥', d: '♦', c: '♣' }[c[1]]}`).join(' ');

/** 場面の説明と、答えの理由。数字は questions.json（アプリの計算）から入れる。 */
const WORDS: { scene: string; why: (q: Question) => string }[] = [
  { scene: 'UTGが2.3bbにレイズ。自分はLJで A♠10♥。', why: (q) => `UTGは強い手に絞っています。コールすると平均${lossOf(q, 'コール')}の損。` },
  { scene: 'リバーでQのペア。相手が4.1bbベット。', why: (q) => `必要な勝率は${pct(q.need)}。Qのペアは${pct(q.equity)}あります。` },
  { scene: 'HJが2.3bbにレイズ。BBの自分は10のペア。', why: (q) => `コールより平均${lossOf(q, 'コール')}得。強い手は、先にポットを大きくします。` },
  { scene: 'リバーでKのペア。でも場にAがある。相手はチェック。', why: (q) => `今の勝率は${pct(q.equity)}。でも1.8bb打つと、コールする手には${pct(q.bets[1]!.called)}しか勝てません。` },
  { scene: '自分はBTN。前は全員フォールド。手札は 6♠5♠。', why: (q) => `後ろは2人だけ。降りるより平均${lossOf(q, 'フォールド')}得です。` },
  { scene: 'ターンで9までのストレート。相手はチェック。', why: (q) => `待つと平均${lossOf(q, 'チェック')}の損。強い手はすぐにポットを大きくします。` },
  { scene: 'LJが2.3bbにレイズ。自分はHJで K♦J♥。', why: (q) => `きれいに見える手でも、コールは平均${lossOf(q, 'コール')}の損です。` },
  { scene: 'リバーでフラッシュが外れて、Aハイ。相手が4.1bbベット。', why: (q) => `必要な勝率は${pct(q.need)}。Aハイでは${pct(q.equity)}しかありません。` },
  { scene: '88でレイズしたら、後ろのHJが7.5bbに3ベット。', why: (q) => `必要な勝率は${pct(q.need)}、こちらは${pct(q.equity)}。降りると平均${lossOf(q, 'フォールド')}の損。` },
  { scene: 'リバーで10のペア。場にはQ。相手はチェック。', why: (q) => `勝率は${pct(q.equity)}でも、大きく打つと平均${lossOf(q, 'ベット 16.9')}の損です。` },
  { scene: '8人テーブルで、最初に動くUTG。手札は A♦3♥。', why: (q) => `Aがあっても、後ろに7人いると参加は平均${lossOf(q, 'レイズ')}の損。` },
  { scene: 'リバーで8までのストレート。相手が1.8bbだけベット。', why: (q) => `コールだけだと、レイズより平均${lossOf(q, 'コール')}取り逃します。` },
  { scene: '自分はHJ。前は全員フォールド。手札は K♦Q♠。', why: (q) => `降りるより平均${lossOf(q, 'フォールド')}得。後ろに4人いても参加できる手です。` },
  { scene: 'リバーでAのペア、キッカーは3。自分が先に動く番。', why: (q) => `勝率は${pct(q.equity)}。でも7.4bb打つと、チェックより平均${lossOf(q, 'ベット 7.4')}の損です。` },
  { scene: '自分はCO。前は全員フォールド。手札は 6♦6♣。', why: (q) => `UTGの22は降りる手でしたが、COの66は降りるより平均${lossOf(q, 'フォールド')}得です。` },
  { scene: 'リバーでQQ。相手が16.9bbの大きなベット。', why: (q) => `怖くても、必要な勝率は${pct(q.need)}。こちらは${pct(q.equity)}あります。` },
  { scene: 'LJが2.3bbにレイズ。自分はBTNで K♥9♣。', why: (q) => `位置が良くても、コールは平均${lossOf(q, 'コール')}の損です。` },
  { scene: 'リバーで10までのストレート。相手はチェック。', why: (q) => `勝率は${pct(q.equity)}。小さく打つより、平均${lossOf(q, 'ベット 1.8')}多く取れます。` },
];
export const answerOf = (q: Question, i = QUESTIONS.indexOf(q)) => {
  const a = optionsOf(q)[q.best];
  return `前回の答え：${a.mark} ${a.label}\n${WORDS[i].why(q)}`;
};
const sceneAlt = (q: Question) => `手札 ${suits(q.hand)}${q.board ? `、場のカード ${suits(q.board)}` : ''}。ポット ${Math.round(q.pot * 10) / 10}bb。選択肢は、${optionsOf(q).map((o) => `${o.mark} ${o.label}`).join('、')}。`;
const question = (i: number, before: string): Post => ({
  image: `x${i + 1}.jpg`, alt: `今日の1問。${QUESTIONS[i].title}${sceneAlt(QUESTIONS[i])}`,
  text: `【今日の1問】\n${WORDS[i].scene}\n\n${optionsOf(QUESTIONS[i]).map((o) => `${o.mark} ${o.label}`).join('\n')}\n\n${before}\n\n${TAG}`,
});

/** 1 週目は、先に渡してあった「1 週間分」と同じ問題。手で予約して出した分も、文の始まりで見分けて飛ばす。 */
const WEEK1: Post[] = ([
  ['BTNが2.3bbにレイズ、SBは降りた。\nBBの自分は J♠7♦。どうする？', 'A フォールド\nB コール\nC 3ベット', '答えは次の投稿で！', '手札 J♠ 7♦。BTN が 2.3bb にレイズ、ポット 4.8bb。'],
  ['AKが外れて、まだ役なし。ターンで相手はチェック。', 'A チェック\nB 3.6bbベット', '前回の答え：B コール\n必要な勝率は約21%。J7でも約39%あります。', '手札 A♠ K♠、場のカード J♥ 8♥ 3♣ 5♠。相手はチェック、ポット 5.5bb。'],
  ['8人テーブルで、最初に動くUTG。手札は22。', 'A フォールド\nB 2.3bbにレイズ\nC オールイン', '前回の答え：A チェック\nベットにコールされると、AKの勝率は約23%に下がります。', '手札 2♥ 2♣。8人テーブルの UTG、後ろに7人。'],
  ['リバーで7ハイ。相手はチェック。あきらめる？', 'A チェック\nB 4.1bbベット', '前回の答え：A フォールド\n22でも、後ろに7人いると参加は平均0.4bbの損。', '手札 7♣ 6♣、場のカード 10♠ 10♥ 5♣ 8♦ Q♣。相手はチェック、ポット 5.5bb。'],
  ['自分はBTN。前の席は全員フォールド。手札は Q♥5♥。', 'A フォールド\nB 2.3bbにレイズ\nC オールイン', '前回の答え：B ベット\n43%降りれば元が取れて、約55%が降ります。', '手札 Q♥ 5♥。BTN で、前の席は全員フォールド。'],
  ['リバーで10のペア。場にはAとJ。相手はチェック。', 'A チェック\nB 1.8bbベット\nC 4.1bbベット', '前回の答え：B レイズ\n後ろは2人だけ。降りるより平均0.3bb得です。', '手札 K♣ 10♣、場のカード A♠ 10♦ 6♣ 3♥ J♠。相手はチェック、ポット 5.5bb。'],
  ['あと1枚でフラッシュ。相手が3.6bbベット。', 'A フォールド\nB コール\nC レイズ', '前回の答え：A チェック\n4.1bb打つと、コールする手には約9%しか勝てません。', '手札 K♥ 10♥、場のカード J♥ 8♥ 3♣ 5♠。相手が 3.6bb ベット、ポット 5.5bb。'],
] as const).map(([scene, options, before, alt], i) => ({
  image: `w${i + 1}.jpg`, alt: `今日の1問。${alt}`, text: `【今日の1問】\n${scene}\n\n${options}\n\n${before}\n\n${TAG}`,
}));

/** 週に 1 回だけ、アプリの紹介を出す（リンクを入れると、1 件の料金が約 13 倍になるため） */
const APP_POSTS: ((before: string) => Post)[] = [
  (before) => ({
    image: '../../../public/social/pin1.jpg', alt: '勝ったのに、損してた。ストレートで勝ったが、最後にベットしていれば、もっと取れたことを示すアプリの画面。',
    text: `勝ったのに損してることがある。\nCPU対戦を1手ごとに採点する無料アプリです。登録なしですぐ打てます♠\n${APP_URL}\n\n${before}\n\n${TAG}`,
  }),
  (before) => ({
    image: '../../../public/social/pin4.jpg', alt: 'どこで損したか全部出る。1ハンド終わるごとに、自分の手と最善の手、損した量を並べた表。',
    text: `自分がどの1手で損したか、ハンドが終わると全部出ます。無料、登録なし♠\n${APP_URL}\n\n${before}\n\n${TAG}`,
  }),
  (before) => ({
    image: '../../../public/social/pin2.jpg', alt: 'GTOの表も見れる。チップが少ない1対1で、オールインしていい手札を色で示した表。',
    text: `日本語で使えるGTOの練習アプリを作っています。この問題みたいなドリルが何問でも解けます。無料♠\n${APP_URL}\n\n${before}\n\n${TAG}`,
  }),
  (before) => ({
    image: '../../../public/social/pin3.jpg', alt: '理由まで、日本語で。なぜその手がいいのかを、1手ごとに言葉で説明する画面。',
    text: `なぜその手がいいのか、1手ごとに日本語で説明が出ます。無料、登録なし♠\n${APP_URL}\n\n${before}\n\n${TAG}`,
  }),
];
const WEEK1_LAST = '前回の答え：B コール\n必要な勝率は約28%、こちらは約42%あります。';

const build = (): Post[] => {
  const out = [...WEEK1, APP_POSTS[0](WEEK1_LAST)];
  for (let w = 0; w * 6 < QUESTIONS.length; w++) {
    for (let k = 0; k < 6; k++) out.push(question(w * 6 + k, k ? answerOf(QUESTIONS[w * 6 + k - 1]) : '答えは次の投稿で！'));
    out.push(APP_POSTS[w + 1](answerOf(QUESTIONS[w * 6 + 5])));
  }
  return out;
};
export const POSTS = build();
