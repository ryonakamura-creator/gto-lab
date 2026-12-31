import { useEffect, useRef, useState } from 'react';
import { COMBO_CARDS, formatCards } from '../../engine/cards';
import { COMBO_CLASS, HAND_CLASSES } from '../../engine/range';
import { postflopDrill } from '../../workers/client';
import { recordVisit } from '../../api/visits';
import { useAuth } from '../auth';
import { Term } from '../Term';
import { DrillTable } from './DrillTable';
import { DEFAULTS, addHabit, diagnose, diceChoice, gradeOf, handOf, noHabits, slots, playOn, questions, type After, type Conditions, type Habits, type Question } from './drill';
import { PRESETS, actionColors, actionLabel, bb, classCells, type Grade } from './model';
import { BB, SB, STACKS, canOpenShove } from '../../solver/sizes';
import { PLAYERS, SEAT_NAMES, seatNames } from './preflopDrill';
import { explain } from './why';
import { ComboTable, StrategyGrid } from './StrategyGrid';

interface Answered { q: Question; choice: number; grade: Grade; after: After }

const HABITS_KEY = 'gto-lab:drill-habits';
const COND_KEY = 'gto-lab:drill-conditions-8';
const load = <T extends object>(key: string, base: T): T => { try { return { ...base, ...(JSON.parse(localStorage.getItem(key) ?? '{}') as Partial<T>) }; } catch { return base; } };
const store = (key: string, v: unknown) => { try { localStorage.setItem(key, JSON.stringify(v)); } catch { /* 保存できなくても解ける */ } };
const MARK = { good: '○', ok: '△', bad: '×' } as const;
const VERDICT = { good: '○ 正解', ok: '△ おしい（小さなミス）', bad: '× 不正解' } as const;

const CHOICES = {
  street: [[0, 'プリフロップ'], [5, 'リバー'], [4, 'ターン（計算に 10 秒ほど）']],
  players: PLAYERS.map((n) => [n, `${n} 人`] as const),
  stack: [[0, 'おまかせ（全部）'], ...STACKS.map((s) => [s, `${s}bb`] as const)],
  position: [['any', 'おまかせ'], ['oop', '先に行動'], ['ip', '後で行動']],
  kind: [['any', 'おまかせ'], ['open', '自分から仕掛けるか'], ['facing', '仕掛けられたら']],
  flow: [['step', '1 人ずつ動く'], ['now', 'すぐ表示']],
  count: [[5, '5 問'], [10, '10 問'], [20, '20 問'], [200, '200 問']],
} as const;

/** 人数を変える。なくなった席を選んでいたら、おまかせに戻す */
const withPlayers = (c: Conditions, players: number): Conditions => ({ ...c, players, seat: c.seat >= SEAT_NAMES.length - players ? c.seat : -1 });

/** 選んだ条件で続けて出題し、正解・理由・GTO の割合を見せ、最後に自分のクセを診断する。 */
export function DrillView() {
  const [cond, setCond] = useState<Conditions>(() => load(COND_KEY, DEFAULTS));
  const [phase, setPhase] = useState<'setup' | 'play' | 'result'>('setup');
  const [q, setQ] = useState<Question | null>(null);
  /** ほかの人の行動を、何回目まで見せたか */
  const [at, setAt] = useState(0);
  /** 答えた後の行動を、何回目まで見せたか */
  const [more, setMore] = useState(0);
  const [answered, setAnswered] = useState<Answered[]>([]);
  const [total, setTotal] = useState(0);
  const [retry, setRetry] = useState(false);
  const [progress, setProgress] = useState('');
  const [error, setError] = useState('');
  const [habits, setHabits] = useState<Habits>(() => load(HABITS_KEY, noHabits()));
  const [selected, setSelected] = useState<number>();
  /** 次の問題を出す関数。解いている間に、裏で 1 問先まで用意しておく */
  const source = useRef<(() => Promise<Question>) | null>(null);
  /** 画面を離れた後や、やめた後に届いた問題を捨てるための番号 */
  const run = useRef(0);
  useEffect(() => () => { run.current++; }, []);
  useEffect(() => store(HABITS_KEY, habits), [habits]);
  useEffect(() => store(COND_KEY, cond), [cond]);

  const last = answered.at(-1);
  const answer = q && last?.q === q ? last : null;

  const over = !!answer && more >= answer.after.steps.length;
  const waiting = !!q && at < q.steps.length;
  // 解いた人として数える。サーバーの起動中でも送っておき、つながったときと次に答えたときに、届いていなければ送り直す
  const { backend } = useAuth(), solved = answered.length;
  useEffect(() => { if (solved && backend !== 'offline') void recordVisit('drill'); }, [solved, backend]);
  // 1 人ずつ動かす。フォールドは短く、賭けた行動は長めに見せる
  useEffect(() => {
    if (!q || at >= q.steps.length) return;
    const before = q.steps[at - 1], timer = setTimeout(() => setAt(at + 1), !before || before.act === 'フォールド' ? 200 : 550);
    return () => clearTimeout(timer);
  }, [q, at]);
  // 答えた後も、残りの人が 1 人ずつ動く。最後に手札を開く
  useEffect(() => {
    if (!answer || more >= answer.after.steps.length) return;
    const timer = setTimeout(() => setMore(more + 1), answer.after.steps[more - 1]?.act === 'フォールド' ? 200 : 550);
    return () => clearTimeout(timer);
  }, [answer, more]);
  // 席と選択肢が 1 画面に入る位置まで動かす（縦に広い画面では、動かさなくても入る）
  const head = useRef<HTMLDivElement>(null);
  useEffect(() => { if (q && (window.innerWidth <= 720 || window.innerHeight < 900)) head.current?.scrollIntoView?.({ block: 'start' }); }, [q]);
  // 答えたら、解説と「次の問題」が見えるところまで動かす（もう見えていれば動かない）
  const feedback = useRef<HTMLDivElement>(null);
  useEffect(() => { if (answer) feedback.current?.scrollIntoView?.({ block: 'nearest' }); }, [answer]);
  const skip = () => { if (q) setAt(q.steps.length); };

  const show = async (id: number) => {
    setQ(null); setError(''); setSelected(undefined);
    try {
      const next = await source.current!();
      if (run.current === id) { setAt(cond.flow === 'step' ? 0 : next.steps.length); setQ(next); }
    } catch (e) { if (run.current === id) setError((e as Error).message); }
  };

  const begin = (next: () => Promise<Question>, count: number, isRetry: boolean) => {
    source.current = next;
    setAnswered([]); setTotal(count); setRetry(isRetry); setPhase('play'); setProgress('');
    void show(++run.current);
  };

  const start = () => {
    const id = run.current + 1; // begin が付ける番号
    let made = 0;
    const gen = questions(postflopDrill, cond, Math.random, (it, share) => { if (run.current === id) setProgress(`（${it} 回計算、誤差 ${(share * 100).toFixed(1)}%）`); });
    const make = async () => { made++; return (await gen.next()).value; };
    let ready: Promise<Question> | null = null;
    begin(async () => {
      const now = await (ready ?? make());
      ready = made < cond.count && run.current === id ? make() : null;
      ready?.catch(() => { /* 失敗は、その問題を出すときに知らせる */ });
      return now;
    }, cond.count, false);
  };

  const again = () => {
    const list = answered.filter((a) => a.grade.kind !== 'good').map((a) => a.q);
    let at = 0;
    begin(() => Promise.resolve(list[at++]), list.length, true);
  };

  const choose = (choice: number) => {
    if (!q || answer || waiting) return;
    const after = playOn(q, choice, Math.random);
    setAnswered((xs) => [...xs, { q, choice, grade: gradeOf(q, choice), after }]);
    setMore(cond.flow === 'step' ? 1 : after.steps.length);
    setSelected(COMBO_CLASS[q.combo]);
    // 解き直しは答えを知っているので、クセには数えない
    if (!retry) setHabits((h) => addHabit(h, q, choice));
  };
  const quit = () => { run.current++; setQ(null); setPhase(answered.length ? 'result' : 'setup'); };
  /** 同じハンドでもう一度番が来たら、続きを次の問題にする（解き直しは、間違えた問題だけを出す） */
  const follow = !retry && answered.length < total ? answer?.after.follow : null;
  const next = () => {
    if (answered.length >= total) { setQ(null); setPhase('result'); }
    else if (follow) { setSelected(undefined); setAt(follow.steps.length); setQ(follow); }
    else void show(run.current);
  };

  // キーボード: 数字で選び、Enter か Space で次へ（ボタンを選んでいるときの Enter は、そのボタンに任せる）
  const keys = useRef({ choose, next, skip, waiting, q, answer });
  keys.current = { choose, next, skip, waiting, q, answer };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.repeat || e.ctrlKey || e.metaKey || e.altKey || (e.target as HTMLElement).closest('input, textarea, select, button, a, summary')) return;
      const k = keys.current, i = Number(e.key) - 1;
      if (k.waiting) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); k.skip(); } } else if (k.q && !k.answer && i >= 0) { const at = slots(k.q)[i]?.at; if (at != null) k.choose(at); }
      else if (k.answer && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); k.next(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const seg = <K extends keyof typeof CHOICES>(key: K, label: string) => (
    <div className="field">
      <label id={`drill-${key}`}>{label}</label>
      <div className="seg" role="group" aria-labelledby={`drill-${key}`}>
        {CHOICES[key].map(([v, text]) => <button key={v} aria-pressed={cond[key] === v} onClick={() => setCond(key === 'players' ? withPlayers(cond, v as number) : { ...cond, [key]: v })}>{text}</button>)}
      </div>
    </div>
  );

  if (phase === 'setup') {
    const seen = diagnose(habits), pre = cond.street === 0, names = seatNames(cond.players), gone = SEAT_NAMES.length - cond.players;
    const empty = pre && cond.kind === 'open' && (cond.seat === BB || (cond.seat === SB && cond.stack > 0 && canOpenShove(cond.stack))) ? `${names[cond.seat - gone]} から仕掛ける問題は、この条件にはありません。席か、スタックか、問題の種類を変えてください。` : '';
    return (
      <div className="stack">
        <section className="panel">
          <h2>問題ドリル</h2>
          <p className="sub">ポーカーのテーブルで、あなたの番が来た場面が続けて出ます。答えると、正解かどうか、<Term id="gto">GTO</Term> の割合、<b>その理由</b>が出ます。最後に、<b>あなたのクセ</b>を診断します。</p>
          <div className="drill-setup">
            {seg('street', 'どこを練習するか')}
            {pre ? <>
              {seg('players', 'テーブルの人数')}{seg('stack', 'みんなのスタック')}
              <div className="field">
                <label id="drill-seat">あなたの席</label>
                <div className="seg" role="group" aria-labelledby="drill-seat">
                  {[[-1, 'おまかせ'] as const, ...names.map((n, i) => [i + gone, n] as const)].map(([v, text]) => <button key={v} aria-pressed={cond.seat === v} onClick={() => setCond({ ...cond, seat: v })}>{text}</button>)}
                </div>
              </div>
            </> : (
            <div className="field">
              <label htmlFor="drill-preset">場面（2 人だけ残っています）</label>
              <select id="drill-preset" value={cond.preset} style={{ alignSelf: 'flex-start' }} onChange={(e) => setCond({ ...cond, preset: e.target.value })}>
                <option value="any">おまかせ</option>{PRESETS.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
              </select>
            </div>
            )}
            {seg('kind', '問題の種類')}
            {!pre && seg('position', 'あなたの順番')}
            {seg('flow', 'ほかの人の動き')}
            {seg('count', '問題の数')}
          </div>
          {empty && <p className="error" role="alert">{empty}</p>}
          <button className="btn big" disabled={!!empty} onClick={start}>始める</button>
          <p className="hint" style={{ marginTop: 14 }}>{pre
            ? 'トーナメントの場面です（BB が 1bb のアンティを払います）。普通に配って打ったときと同じ割合で、いろいろな場面が出ます。答えは近似です。争うのは 3 人までとし、レイズの大きさは場面ごとに 1 種類に絞り、フロップから先の取り分は見積もっています。見積もりを変えると正誤が入れ替わった手札は、出題しません。人数を減らすと、前の席からなくなります。'
            : 'それまでのストリートは、2 人ともチェックした設定です。2 人のレンジは、よくある形を手で書いた例です。'}</p>
        </section>
        {seen.length > 0 && (
          <section className="panel">
            <h3>これまでのクセ（通算）</h3>
            <HabitList habits={habits} />
            <button className="btn secondary small" onClick={() => setHabits(noHabits())}>クセの記録を消す</button>
          </section>
        )}
      </div>
    );
  }

  if (phase === 'result') {
    const good = answered.filter((a) => a.grade.kind === 'good').length, missed = answered.length - good;
    const loss = answered.reduce((s, a) => s + a.grade.loss, 0);
    return (
      <div className="stack">
        <section className="panel">
          <h2>{retry ? '解き直しの結果' : '結果'}: {answered.length} 問中 {good} 問正解</h2>
          <Marks answered={answered} total={answered.length} />
          <p className="sub" style={{ marginTop: 12 }}>GTO より損した量は、合わせて {loss.toFixed(2)}bb（1 問あたり {(loss / answered.length).toFixed(2)}bb）です。</p>
          <div className="row">
            {missed > 0 && <button className="btn" onClick={again}>間違えた {missed} 問を解き直す</button>}
            <button className={`btn${missed ? ' secondary' : ''}`} onClick={start}>同じ条件でもう一度</button>
            <button className="btn secondary" onClick={() => setPhase('setup')}>条件を変える</button>
          </div>
        </section>
        {!retry && (
          <section className="panel">
            <h3>今回のクセ</h3>
            <HabitList habits={answered.reduce((h, a) => addHabit(h, a.q, a.choice), noHabits())} />
            <p className="hint">同じ手札で GTO が選ぶ平均の回数と比べています。問題が少ないうちは目安です。「条件を変える」の画面で、通算も見られます。</p>
          </section>
        )}
        <section className="panel">
          <h3>問題ごとの答え</h3>
          <table className="data review">
            <thead><tr><th>場面</th><th>あなた</th><th>一番いい手</th><th style={{ textAlign: 'right' }}>損失</th><th /></tr></thead>
            <tbody>
              {answered.map((a, i) => (
                <tr key={i}>
                  <td>{formatCards(COMBO_CARDS[a.q.combo])} ・ {a.q.pre ? `${a.q.place}・${a.q.story.filter((s) => !s.startsWith('あなた') && !s.endsWith('フォールド')).at(-1) ?? '自分から'}` : formatCards(a.q.view.board)}</td>
                  <td data-label="あなた">{actionLabel(a.q.view.actions[a.choice])}</td>
                  <td data-label="一番いい手">{actionLabel(a.q.view.actions[a.grade.bestId])}</td>
                  <td className="n" data-label="損失">{a.q.view.actions[a.choice].off ? '—' : `${a.grade.loss.toFixed(2)}bb`}</td>
                  <td>{MARK[a.grade.kind]}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      </div>
    );
  }

  const no = answered.length + (answer ? 0 : 1);
  const cells = answer ? classCells(answer.q.view, answer.q.combo) : [];
  const pick = answer ? handOf(answer.q) : null, dice = answer && pick ? diceChoice(pick.freq, answer.q.dice) : 0;
  const colors = q ? actionColors(q.view.actions) : [], buttons = q ? slots(q) : [];
  const cell = selected === undefined ? null : cells[selected];
  return (
    <div className="stack">
      <section className="panel">
        <div className="drill-head" ref={head}><b>{no} / {total} 問目{retry && '（解き直し）'}</b><button className="btn secondary small" onClick={quit}>やめる</button></div>
        <Marks answered={answered} total={total} now={no - 1} />
        {!q && !error && <p className="hint" role="status">問題を作っています…{progress}</p>}
        {error && <div className="row"><p className="error" role="alert">{error}</p><button className="btn secondary" onClick={() => setPhase('setup')}>条件の画面に戻る</button></div>}
        {q && (
          <>
            <p className="sub" style={{ margin: '14px 0 10px' }}>{q.scene} ・ あなたは <b>{q.place}</b>{!waiting && q.view.toCall > 0 && ` ・ コールに ${bb(q.view.toCall)}`}{!waiting && <span className="dice" title="混ぜて打つ手札で、どれを選ぶかを決める乱数（1〜100）。大きいほど、攻める手を選びます"> ・ 乱数 {q.dice}</span>}</p>
            <ol className="drill-flow" aria-label="ここまでの流れ">
              {q.steps.slice(0, at + 1).map((s, i) => <li key={i} className={`${i === at ? 'now' : ''}${s.act === 'フォールド' ? ' fold' : ''}`}><b>{q.seats[s.seat].hero ? 'あなた' : q.seats[s.seat].name}</b> {i < at ? s.act : '…'}</li>)}
              {!waiting && !answer && <li className="now"><b>あなた</b> の番</li>}
              {answer?.after.steps.slice(0, more).map((s, i) => <li key={`a${i}`} className={`${i === more - 1 ? 'now' : ''}${s.act === 'フォールド' ? ' fold' : ''}`}><b>{q.seats[s.seat].hero ? 'あなた' : q.seats[s.seat].name}</b> {s.act}</li>)}
            </ol>
            <DrillTable key={`${q.combo} ${q.scene}`} q={q} at={at} after={answer?.after.steps.slice(0, more)} open={over} />
            <div className={`drill-choices n${waiting ? 1 : buttons.length}`}>
              {waiting ? <button className="btn secondary" onClick={skip}>自分の番までとばす</button> : buttons.map(({ kind, label, at: i }, n) => {
                const cls = `btn pf-choice act-${kind}`;
                if (i === null) return <button key={n} className={`${cls} none`} disabled title="この場面では選べない手です">{label}</button>;
                const mine = answer?.choice === i, best = answer?.grade.bestId === i, ev = pick?.ev[i];
                return (
                  <button key={n} className={`${cls}${!answer ? '' : mine ? ` picked ${answer.grade.kind}` : best ? ' picked good' : ' rest'}`} style={{ background: colors[i] }} disabled={!!answer} onClick={() => choose(i)}>
                    {answer && (mine || best) && <i className="mark" aria-hidden="true">{MARK[mine ? answer.grade.kind : 'good']}</i>}
                    {label}{pick && ev !== undefined && <span className="ev-chip">{Math.round(pick.freq[i] * 100)}%{Number.isFinite(ev) && `・EV ${ev.toFixed(2)}`}</span>}
                  </button>
                );
              })}
            </div>
            {!waiting && !answer && buttons.some((x) => x.at === null) && <p className="drill-none">薄いボタンは、この場面では選べない手です。</p>}
            {pick && <div key={no} className="drill-mix" aria-hidden="true">{pick.freq.map((f, i) => <i key={i} style={{ width: `${f * 100}%`, background: colors[i] }} />)}</div>}
            {answer && (
              <div className={`feedback ${answer.grade.kind}`} style={{ marginTop: 14 }}>
                <div ref={feedback} role="status">
                <div className="title">{VERDICT[answer.grade.kind]}</div>
                <div>{q.view.actions[answer.choice].off ?? (answer.choice === answer.grade.bestId ? '一番いい手です。' : answer.grade.loss < 0.005 ? '一番いい手と EV が同じです。' : `一番いい「${actionLabel(q.view.actions[answer.grade.bestId])}」より ${answer.grade.loss.toFixed(2)}bb${q.pre ? ' ' : `（ポットの ${(answer.grade.share * 100).toFixed(1)}%）`}少ない手です。${answer.grade.kind === 'good' ? 'この差は計算の誤差の範囲とみなします。' : ''}`)}</div>
                {answer.after.text && <p className="drill-after">{over ? answer.after.text : 'ほかの人が動いています…'}</p>}
                <button className="btn" style={{ marginTop: 12 }} onClick={next}>{answered.length >= total ? '結果を見る' : follow ? 'このハンドの続きへ' : '次の問題'}</button>
                </div>
                <div className="drill-why" role="group" aria-label="くわしい解説">
                  {explain(q, answer.choice).map((n) => <section key={n.head}><h4>{n.head}</h4>{n.lines.map((t) => <p key={t}>{t}</p>)}</section>)}
                </div>
                <div className="hint" style={{ marginTop: 8 }}>ボタンの数字は、GTO がその手を選ぶ割合と EV（bb）です。{pick && Math.max(...pick.freq) < 0.85 && ` 乱数 ${q.dice} のとおりに混ぜるなら、「${actionLabel(q.view.actions[dice])}」を選びます（数が大きいほど攻める手）。`}</div>
              </div>
            )}
          </>
        )}
      </section>
      {answer && (
        <section key={no} className="panel drill-range">
          <h3>この場面の、あなたのレンジ全体の GTO</h3>
          <p className="drill-spot"><span>あなたの席 <b>{answer.q.place}</b></span><span>手札 <b>{formatCards(COMBO_CARDS[answer.q.combo])}</b>（白枠）</span><span>{situation(answer.q)}</span></p>
          <div className="pf-result">
            <div><StrategyGrid cells={cells} actions={answer.q.view.actions} selected={selected} highlight={COMBO_CLASS[answer.q.combo]} onSelect={setSelected} /></div>
            {cell && <ComboTable cell={answer.q.pre ? { ...cell, hands: [cell.hands.find((h) => h.combo === answer.q.combo) ?? cell.hands[0]] } : cell} label={HAND_CLASSES[selected!].label} actions={answer.q.view.actions} mark={answer.q.combo} />}
          </div>
        </section>
      )}
    </div>
  );
}

/** ここまでの流れを、フォールドを除いて短くまとめる */
function situation(q: Question): string {
  const did = q.steps.filter((s) => s.act !== 'フォールド').map((s) => `${q.seats[s.seat].hero ? 'あなた' : q.seats[s.seat].name} ${s.act}`);
  return did.length ? did.join(' → ') : q.pre ? '前の人は全員フォールド' : 'あなたが最初に動く';
}

function Marks({ answered, total, now }: { answered: Answered[]; total: number; now?: number }) {
  // 問題が多いときは、今のあたりの 12 問だけ見せる
  const some = now === undefined || total <= 20 ? total : 12, from = now === undefined ? 0 : Math.max(0, Math.min(now - 9, total - some));
  return (
    <div className="drill-marks" aria-label="ここまでの答え">
      {Array.from({ length: some }, (_, n) => n + from).map((i) => <i key={i} className={`${answered[i]?.grade.kind ?? ''}${i === now ? ' now' : ''}`}>{answered[i] ? MARK[answered[i].grade.kind] : i + 1}</i>)}
    </div>
  );
}

/** 棒 = 自分が選んだ割合、縦線 = 同じ手札で GTO が選ぶ割合。 */
function HabitList({ habits }: { habits: Habits }) {
  return (
    <>
      {diagnose(habits).map((d) => (
        <div key={d.id} className={`habit ${d.state}`}>
          <div className="title"><b>{d.label}</b>: {d.n} 問中 {d.mine} 回（GTO なら平均 {d.gto.toFixed(1)} 回）</div>
          <div className="habit-bar" aria-hidden="true"><i style={{ width: `${(d.mine / d.n) * 100}%` }} /><b style={{ left: `${(d.gto / d.n) * 100}%` }} /></div>
          <div className="hint">{d.text}</div>
        </div>
      ))}
    </>
  );
}
