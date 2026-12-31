# ♠ GTO Lab — ポーカー練習アプリ

[![CI](https://github.com/ryonakamura-creator/gto-lab/actions/workflows/ci.yml/badge.svg)](https://github.com/ryonakamura-creator/gto-lab/actions/workflows/ci.yml)

**デモ: [ryonakamura-creator.github.io/gto-lab](https://ryonakamura-creator.github.io/gto-lab/)**（ログイン・ハンド保存・成績分析まで動きます。サーバーは無料プランのため、しばらく使われていないと「ログイン / 登録」が出るまで 1 分ほどかかります。CPU 対戦などはその間も使えます）

ポーカーの GTO（ゲーム理論最適）戦略を、**外部ライブラリなしでゼロから実装した** CFR ソルバーで計算し、学習できる Web アプリです。
役判定エンジン・エクイティ計算・ナッシュ均衡ソルバー・トレーナーをすべて TypeScript で書き、正しさを数学的に検証できる形でテストしています。
バックエンドは **Ruby on Rails（API モード）+ PostgreSQL** で、ログインしたユーザーの全ハンドを保存し、苦手な場面の分析と復習問題を提供します。復習では、計算結果と数字を照合した **AI コーチ（Claude）** の解説も読めます（公開デモではオフ）。

**工夫した点**

1. **計算の正しさを、答えの分かっている問題で確かめる**: 役判定は 5 枚の全 2,598,960 通り、ソルバーは解析解のある Kuhn ポーカーと照合しています（[正しさの検証](#正しさの検証テスト)）。
2. **利用者の指摘から、原因を調べて直す**: 「最善が約 200bb のオールインと出る」という指摘を受けて同じ場面を再現し、CPU が大きなベットに降りすぎていたことを突き止めました。CPU と採点の基準を直し、その場面をテストに加えています（[PR 25](https://github.com/ryonakamura-creator/gto-lab/pull/25)）。
3. **AI の答えをそのまま信じない**: AI コーチの解説に出る数字を計算結果と照合し、合わなければ本文を表示しません（[check.rb](backend/app/services/coach/check.rb)）。テストは偽の応答で行っていて、本物の API での精度はまだ測っていません。

| CPU 対戦（5 人・各アクションの EV と相手ごとの推定レンジ） | 成績分析（苦手な場面を損失の大きい順に） |
|---|---|
| ![CPU 対戦](docs/screenshot-play.jpg) | ![成績分析](docs/screenshot-analysis.jpg) |

![ソルバー](docs/screenshot-solver.jpg)

## 構成（どこで何が動くか）

```mermaid
flowchart LR
  subgraph Browser["ブラウザ（React + TypeScript）"]
    UI["画面"] -->|"型付き RPC"| W["Web Worker<br/>CFR ソルバー・EV シミュレーション"]
  end
  UI -->|"REST / JSON<br/>Bearer トークン"| API["Rails 8 API"]
  API --> DB[("PostgreSQL")]
```

| 部分 | 担当 | 動く場所 |
|---|---|---|
| 役判定・ソルバー・EV 計算 | TypeScript（ブラウザの Web Worker） | 公開デモ（GitHub Pages）・ローカル |
| ログイン・ハンド保存・成績の集計・復習 | Ruby on Rails 8 + PostgreSQL | 公開デモ（Render ＋ Neon）・ローカル（Docker Compose）・GitHub Codespaces |

計算をブラウザ側に置いたのは、1 場面ごとに数千回のシミュレーションをするため、サーバーで回すとユーザー数に比例してサーバー負荷が増えるからです。Rails はブラウザから送られてきた「各アクションの EV」を受け取り、そこから最善手・損失・場面の種類・評価を計算して保存・集計します。

## 機能

| 画面 | 内容 |
|---|---|
| **CPU対戦** | CPU を相手に **2〜6 人**のノーリミットホールデムを最後までプレイ（ポジションごとにレンジを変える CPU、サイドポット対応）。自分の番ごとに**全アクションの EV**、残っている CPU **それぞれの推定レンジ**、推定レンジに対する勝率、ポットオッズに加えて、**「なぜそれが最善か」の解説**（バリューかブラフか、相手が何 % 降りるか、ブラフの損益分岐点、アウツ、主導権など）を表示。「答え合わせ」モードでは行動後に最善手と損失を表示し、ハンド終了後に全判断を振り返れる |
| **成績分析**（Rails） | **登録しなくても「サンプルを見る」で内容を確認できます**（自動プレイのハンドを Rails で集計した実データ。[生成スクリプト](scripts/gen-sample-analysis.ts)）。ログインすると CPU 対戦の全ハンド・全判断をサーバーに保存。場面の種類（「BB でオープンに対して」「リバーでベットに対して」など）ごとに EV の損失を SQL で集計し、**伸びしろの大きい順に苦手な場面**を表示。ミスした場面を**復習問題**として、日をあけてくり返し出題（間違えたら翌日、続けて正解すると 3 日後・7 日後、3 回続けて正解で卒業）。答えたあとに **AI コーチ（Claude）** に「なぜその手が最善か」を聞ける |
| **ソルバー** | ヘッズアップ Push/Fold のナッシュ均衡を、任意のスタック・アンティで計算。13×13 グリッドで混合戦略・各アクションの EV を表示し、exploitability の収束をグラフ化。**2 人のターンとリバー**も、レンジ・ポット・ベットの大きさを指定してブラウザの中で解ける（リバーは 1 秒以内、ターンはパソコンで 10 秒前後）。**CPU 対戦の振り返りの「GTO で見る」**を押すと、入力なしでその場面を解き、自分の手と比べられる |
| **問題ドリル** | スタック・席・場面を選ぶと、8 人テーブルの問題が続けて出る。ほかの人が 1 人ずつ動き、あなたの番で止まる。答えるたびに、正誤・GTO の割合・**数字を使った理由**を出し、最後に「降りすぎ」などの**クセを診断**する。プリフロップの答えは `npm run gen:table` で先に計算した近似（下の制約を参照）。ターン・リバーはその場で解く |
| **トレーナー** | ランダムなハンド・スタック・ポジションで出題。GTO との EV 差（bb）で採点し、成績をローカルに保存。キーボード操作（F / J / Space）対応。ターン・リバーは、**GTO の割合どおりに打つ相手**と最後まで対戦し、1 手ごとに EV の差で採点 |
| **エクイティ計算** | 2〜6 人、ハンドまたはレンジ表記（`TT+, AQs+, A5s-A2s, KQo:0.5`）、ボード指定に対応。小さい木は全列挙で厳密計算、それ以外は標準誤差つきモンテカルロ |
| **理論と検証** | CFR の解説と、解析解が既知の Kuhn ポーカーをブラウザ内で解いて理論値と比較するライブ検証 |
| **用語集** | 初心者向けに 46 語を 6 カテゴリで解説。検索・絞り込み対応。各画面の用語（点線の下線）にカーソルを当てると意味が出て、クリックで用語集の該当項目へジャンプ |

ポーカー初心者でも使えるよう、各画面に「はじめての方へ」ガイドと、ワンクリックで試せる入力例を用意しています。

## 技術的なポイント

### 1. 自作の CFR ソルバー（[src/solver](src/solver)）
- **汎用ゲーム木 CFR**（[cfr.ts](src/solver/cfr.ts)）: CFR+ と **Discounted CFR**（Brown & Sandholm, AAAI 2019）を実装。
- **厳密なベストレスポンス / exploitability 計算**: 完全記憶ゲームでは「自分の行動数」の降順に情報集合を決めれば、後続の選択がすべて確定済みになる性質を使い、情報集合単位で正しい最善応答を求めています（ノード単位の貪欲法は不正確になるため）。
- **Push/Fold を行列形式で解く**（[pushfold.ts](src/solver/pushfold.ts)）: 偶然手番が 169×169 あるゲームを木で辿らず、1 イテレーション＝密な行列演算 2 回に落とし込みました。**10bb の均衡を約 0.2 秒、exploitability 0.0001 mbb/hand** まで解けます。
- **カード除去の正確な扱い**: クラス対戦の確率は「両者のカードが重ならない組み合わせ数」で重み付け（AA 対 AA は 6 通り、総計 1326×1225 通りをテストで確認）。

- **ターン・リバーをベクトル化 CFR で解く**（[postflop.ts](src/solver/postflop.ts)）: 手札の組ごとではなく、公開情報の木の各地点で全部の手札の価値をまとめて計算します。ショーダウンは手札を強さの順に並べて 2 回なめるだけで済み、カードの重なりも正しく除けます。

### 2. CPU 対戦の EV 計算（[src/game](src/game)）
- **ゲームエンジン**（[holdem.ts](src/game/holdem.ts)）: 2〜6 人のブラインド・行動順、ミニマムレイズ、「足りないオールインはアクションを再開しない」ルール、**サイドポット**、ランアウトまでを純粋関数の状態機械で実装。チップは 1bb = 100 の整数で扱い、サイドポットの配分が厳密に正しいこと、ランダムな 2〜6 人の 600 ハンドで毎アクション後にチップ総量が保存されることをテスト。
- **レンジ推定（ベイズ更新）**（[ev.ts](src/game/ev.ts)）: 降りていない CPU それぞれについて、取り得る 1,326 通りの手札ごとに「その手札ならこれまでの行動をとる確率」を掛け合わせ、レンジを推定。シミュレーションでは各 CPU の手札を、カードが重ならないように推定レンジから順に引く。CPU の本当の手札は一切使わない（降りた CPU の手札も使わない）。
- **ロールアウト + 共通乱数法**: 推定レンジから相手の手札を引き、各アクションのあとハンドの最後までを 2,500 回シミュレーション。全アクションで同じ乱数列を使うことで、アクション間の EV 差の分散を下げている（Web Worker 上で実行）。
- **その後の自分の打ち方**: 「コールしたあと、自分はどう打つか」で EV は大きく変わる。CPU と同じ打ち方に固定すると、弱い手でも降りずに払い続ける前提になり、コールの損を大きく見積もってしまう。そこで慎重さの違う 4 通り（「もう払わない」を含む）を少ない回数で試し、アクションごとに一番良いものを選んでから、**別の乱数で** EV を測る（選んだこと自体で EV が高めに出ないように）。4 通りから選ぶだけなので、本当の最善よりは控えめな値になる。
- **CPU 戦略**（[cpu.ts](src/game/cpu.ts)）: プリフロップは「ポジションごとに上位何 % の手で参加するか」（UTG 約 15%〜BTN 約 40%）、フロップ以降は手の強さ・ポットオッズ・ベットサイズ・相手の人数から確率的に行動。相手が k 人なら「全員に勝つ確率 ≈ 1 人に勝つ確率の k 乗」として必要勝率を換算する。
- **CPU の調整を数字で検証**: [scripts/cpu-stats.ts](scripts/cpu-stats.ts) で CPU 同士を数千ハンド対戦させ、VPIP・PFR、ポジションごとの収支、**ベットに対するフォールド率をミニマム・ディフェンス頻度（MDF）と比較**。「CPU がすぐ降りる」という指摘を受けて、フロップの小さなベットに対するフォールド率を 53% → 37% に下げ（理論上の目安 25%、人間の典型 35〜40%）、大きなベットにはほぼ MDF どおりに降りるよう調整した。[scripts/bluff-check.ts](scripts/bluff-check.ts) では、勝ち目のない手でベットするだけで得になる場面がないかをサイズ別に測る。
- **プロの基本に沿ったライン**: 主導権（前のストリートで最後にレイズした人）を見て打ち方を変える。主導権のない側は先にベットせず（ドンクベットはほぼしない）、強い手はチェックレイズで返す。C ベットは相手が多いほど控えめ。一番乗りのリンプはしない。ベットサイズは手の強さではなくストリートで決める（サイズで手を読まれないように）。[cpu-stats.ts](scripts/cpu-stats.ts) でプロの目安と比較し、ドンクベット率を 36〜46% → 3〜6%、チェックレイズ率を 2〜3% → 10〜18% に直した。
- **最善手の解説**（[explain.ts](src/game/explain.ts)）: シミュレーション中に「ベットしたら相手が全員すぐ降りた割合」「降りなかったときの平均 EV」を記録し、推定レンジに対して今何割勝っているか・アウツと合わせて、バリューベット／セミブラフ／ブラフ／ポットコントロールなどの考え方に当てはめて文章にする。React に依存しない純粋関数なので単体テストしている。
- **CPU のタイプ**: 上の「リアル」に加えて、練習向けの「よく参加する」タイプ（初期値）を用意。参加する手を広げ、ベットに降りにくくしたもので、5 人のセルフプレイでフロップに進む割合が 41% → 60%、ショーダウンまで行く割合が 10% → 25% になる。推定レンジとロールアウトも同じタイプの戦略で計算する。
- 表示する EV は「GTO の EV」ではなく**この CPU を相手にした場合の EV**です。CPU には癖があるので、それを突く手が最善になることもあります。
- **大きすぎるオールインは最善にしない**: 「5.5bb のポットに 197.5bb のオールインが最善と出る」という利用者の指摘を再現すると、CPU がほぼ必ず（約 99%）降り、ストレートでも半分ほど降りていたのが原因だった。CPU は自分の手札でスリーカード以上を作ったら降りにくくし、コール後のポットの 2 倍を超えるオールイン（20bb でのリレイズなどは除く）は、EV を表示しても「最善」と採点の基準からは外す。

### 3. Rails バックエンド（[backend](backend)）
- **計算はブラウザ、データの保存と分析はサーバー**と役割を分けた構成。重い EV 計算はクライアント（Web Worker）で行い、Rails は計算結果を受け取って保存・集計する。サーバーが止まっていても、成績分析以外はすべて動く。
- **認証**: `has_secure_password`（bcrypt）と Rails 8 の `generates_token_for` による Bearer トークン。パスワードを変更すると古いトークンは自動で無効になる。ログイン API には `rate_limit` で総当たり対策。新規登録も 1 IP あたり 1 時間 10 回、全体で 1 日 200 回までに制限。
- **データ設計**: `users` → `hand_records` → `decisions`。1 ハンドと全判断を 1 トランザクションで保存し、1 つでも不正なら丸ごと保存しない。送られてくるのは「各アクションの EV の一覧」と「選んだアクション」だけで、最善手・損失・場面の種類・評価はそこから**サーバー側で導出**して保存する（[decision.rb](backend/app/models/decision.rb)）。シミュレーション自体はサーバーでは行わない（制約は下の「既知の制約」を参照）。
- **集計は DB 側で**: 苦手な場面の集計は `GROUP BY` と集計関数で PostgreSQL に任せる（[stats_query.rb](backend/app/services/stats_query.rb)）。よく使う検索には複合インデックスと、復習の対象になる「ミス」だけに絞った**部分インデックス**を張っている。
- **機密情報の検査**: gitleaks で全コミット履歴を CI で検査（[secret-scan.yml](.github/workflows/secret-scan.yml)）。`master.key` などの秘密鍵は `.gitignore` で除外し、本番は環境変数で渡す前提。
- **テスト**: RSpec + FactoryBot で 89 個。認証、トークン失効、トランザクションのロールバック、集計の正しさ、**他人のデータに触れないこと**、AI コーチの検証を確認。

### 4. AI コーチ：LLM の答えを数字で検証する（[backend/app/services/coach](backend/app/services/coach)）
復習で答えたあと、Claude（`claude-opus-5-6`）に「なぜその手が最善か」を中級者向けに解説させます。LLM はもっともらしい数字を作ってしまうことがあるので、**LLM には計算させず、出てきた数字はすべて照合する**作りにしました。
- **事実だけを渡す**（[facts.rb](backend/app/services/coach/facts.rb)）: 各選択肢の EV・推定勝率・必要勝率・ポットなど、GTO Lab が計算済みの数字を `ev:call = -2.0bb` のようなキーつきの「事実」として渡し、それ以外の数字は使わないよう指示する。
- **答えの形を決める**: 解説は strict なツール入力（JSON スキーマ）で受け取り、理由ごとに「使った数字と、その元になった事実のキー」を申告させる。
- **機械的に照合する**（[check.rb](backend/app/services/coach/check.rb)）: ① 挙げた最善手がシミュレーションの最善手と同じか、② 申告した数字が事実と一致するか、③ 文中の「〜bb」「〜%」がすべて事実か事実どうしの差（EV の差、勝率と必要勝率の差）で説明できるか、を確かめる。全角数字や丸め（30.49% →「約 30%」）は許す。
- **1 回だけ書き直させる**（[explainer.rb](backend/app/services/coach/explainer.rb)）: 食い違いがあれば、何が違うかを `tool_result`（`is_error: true`）で返して書き直させる。それでも合わなければ**本文は画面に出さず**、合わなかった点だけを見せる。
- **コストと安全**: 解説は判断ごとに DB に保存し、同じ場面では API を呼ばない。回数は 1 人 1 時間 20 回に加えて、全体でも 1 時間 30 回・新しい解説は 24 時間 50 件までに制限（アカウントを増やしても料金が青天井にならない）。1 回の呼び出しは 60 秒で打ち切り、SDK の自動再試行は使わない。API キーはサーバーの環境変数だけに置き、ブラウザには渡さない。テストでは本物の API の代わりに決まった答えを返すクライアントを使う（[fake_claude.rb](backend/spec/support/fake_claude.rb)）。
- **精度の測り方**: `bin/rails coach:eval` で、正解の分かっている 8 場面を解説させ、「1 回目で検証に通った割合」「最終的に通った割合」「トークン数と料金」を表示する（[coach.rake](backend/lib/tasks/coach.rake)）。プロンプトを変えたら、このタスクで前後を比べる。

### 5. 高速な役判定（[evaluator.ts](src/engine/evaluator.ts)）
- カードを整数（`rank*4+suit`）で表し、スートごとの 13bit マスクと事前計算したストレート表で判定。ホットループでメモリ確保ゼロ。
- **約 400 万ハンド/秒**（7 枚、Node.js、シングルスレッド。`npm run bench`）。

### 6. 計算を UI から分離
- 重い計算はすべて **Web Worker** 上で実行し、Promise ベースの RPC（[client.ts](src/workers/client.ts)）で呼び出し。進捗をストリーミングし、解はメモ化してトレーナーで再利用します。

### 7. 事前計算パイプライン
- 169×169 のプリフロップ・エクイティ行列は [scripts/gen-preflop-equity.ts](scripts/gen-preflop-equity.ts) で生成（各ペア 12,000 サンプル、最大標準誤差 0.46%）。[scripts/verify-equity.ts](scripts/verify-equity.ts) で全列挙の厳密値と突き合わせて検証できます。

### 8. Threads への自動投稿（[scripts/threads](scripts/threads)）
- ポーカーの問題と答えを、GitHub Actions から 1 日 1 件、自分のアカウントに投稿します。**Threads の公式 API だけ**を使い、画面の自動操作や、自動の返信・いいね・フォローはしません。しくみと止め方は [docs/threads.md](docs/threads.md) にあります。

## 正しさの検証（テスト）

フロントエンドは `npm test` で 220 個、バックエンドは RSpec で 89 個のテストが走り、GitHub Actions で毎回実行しています（ゲームエンジン・CPU・EV 計算、用語集のリンク切れ検出を含む）。数値の「それっぽさ」ではなく、**理論値・既知の厳密値との一致**を確認しています。

| 対象 | 検証内容 |
|---|---|
| 役判定 | 5 枚の全 **2,598,960 通り**を判定し、役ごとの出現数が教科書の値と完全一致 |
| エクイティ | AsAh vs KsKh の全列挙（1,712,304 ボード）が **82.64%**、モンテカルロが厳密値の 4σ 以内 |
| CFR | Kuhn ポーカーのゲーム値が解析解 **−1/18** に一致し、戦略が既知の均衡族（α ∈ [0, 1/3]）に収まる |
| ターン・リバー | 答えが計算で分かる場面（最強の手かブラフか）で、ブラフとコールの割合が理論値に一致。小さな場面では、方法の違う汎用 CFR の答えとも一致。広いレンジのリバーで exploitability がポットの 0.3% 以下 |
| Push/Fold | 10bb の均衡が既知のチャートと一致、exploitability < 0.05 mbb/hand、スタックが深いほどレンジが狭まる |

画面も、React Testing Library で実際の操作に近い形でテストしています（17 個）。ログイン、CPU 対戦を 1 ハンド最後まで打つ流れ、保存に失敗したときの送り直し、復習の答え合わせ、照合に通らなかった AI の解説を見せないことなどです。サーバーの代わりに決めた返事を返すので、本物のブラウザとサーバーをつないだ E2E テストではありません。

書き方の間違いは ESLint（`npm run lint`）で調べます。型の情報も使い、`await` の付け忘れや、React のフックの使い方の間違いを CI で止めます。

## 既知の制約とトレードオフ

- **8 人のプリフロップの答えは近似**（[table.ts](src/solver/table.ts)）: 争うのは 3 人まで（4 人目のコールは省く）、レイズは場面ごとに 1 種類の大きさとオールインだけ（最初からのオールインは 20bb まで、レイズへのオールインは 30bb まで）。レイズが返された後に、新しく加わる人はいない。フロップから先の取り分は、ターンのソルバーで100 以上の場を解いて測った式（[measure-postflop.ts](scripts/measure-postflop.ts)）で見積もっている。フロップでのベットは入っていない。見積もりを 3 通りに変えて解き、「ほぼ最善」が「はっきり損」に変わる手札は出題しない。2 人のオールイン勝負では、厳密な計算と一致することをテストで確かめている。人数・スタック（12・20・30・40・60・100bb）・リンプ・レイズの額（[sizes.ts](src/solver/sizes.ts)）は、GTO Wizard の「MTT・チップ EV・8 人・リンプあり」に合わせたが、確かめられなかった額は近い値で補っている。場面は、普通に配って打ったときに起きる割合で出す。
- **EV の値はクライアントが計算したもの**: サーバーは EV の一覧から最善手や損失を導くだけで、EV そのものが正しいかは検証していません。改ざんされても影響するのはその人自身の成績だけなので、サーバー負荷とのトレードオフとして許容しています。ランキングなど他人と比べる機能を作るなら、サーバー側で再計算（または抜き取り検証）が必要です。
- **トークンを localStorage に保存している**: 実装が単純な反面、XSS があるとトークンを盗まれます。React の自動エスケープに頼り、`dangerouslySetInnerHTML` は使っていません。対策として、本番ビルドには Content-Security-Policy を入れ、外部スクリプトの読み込みと、自分のオリジン（と設定した API）以外への通信を禁止しています（[vite.config.ts](vite.config.ts)）。さらに安全にするなら、HttpOnly Cookie ＋ CSRF 対策に移すのが次の改善です。
- **表示する EV は「この CPU 相手」の EV**: CPU の戦略は GTO ではないので、EV が最大の手が GTO の正解とは限りません。
- **パスワードの再設定は、メールの設定をした環境だけ**: 環境変数 `BREVO_API_KEY`・`MAIL_FROM`・`APP_URL` がそろうと使えます（Render の無料プランは SMTP を止めているので、Brevo の HTTP API で送る。リンクは 30 分間・1 回だけ有効）。開発環境では、メールの代わりにリンクが Rails のログに出ます。退会（アカウントと全データの削除）は、ログイン中に画面からできます。集める情報と使い道は、アプリの「個人情報の扱い」に書いています（[PrivacyView.tsx](src/ui/PrivacyView.tsx)）。
- **利用者数は合計だけを数える**: 「その日・その週に初めて開いた、1 ハンド以上遊んだ」をブラウザが覚えておき、初めてのときだけサーバーの合計を 1 増やします（[visits.ts](src/api/visits.ts)、[visit_count.rb](backend/app/models/visit_count.rb)）。人を見分ける番号を送らないので個人情報は残りませんが、端末が違えば別の人として数えるなど、数字は目安です。環境変数 `OWNER_EMAIL` のアドレスでログインすると、メニューの「利用者数」で見られます。
- **CORS は 1 つのオリジンだけ許可**: 公開版は画面（GitHub Pages）と API（Render）のドメインが違うため、`FRONTEND_ORIGIN` に書いたオリジンだけを許可しています。`origins "*"` のような広い許可は入れていません。ローカルと Codespaces ではプロキシ経由で同じオリジンになるので、CORS は無効のままです（[cors.rb](backend/config/initializers/cors.rb)）。
- **AI コーチは本物の API でまだ評価していない**: テストは決まった答えを返す偽のクライアントで行っています。`coach:eval` は用意してありますが、API キーと料金が必要なため、実際の Claude での検証通過率はまだ測っていません。
- **AI コーチに送るデータ**: 送るのは場面の情報（手札・ボード・EV・勝率など）だけで、メールアドレスや名前は送りません。`claude-opus-5-6` は Anthropic 側で 30 日間データが保持されるモデルです。
- **公開デモでは AI コーチはオフ**: API の料金がかかるため、公開版には API キーを設定していません。ボタンを押すと、使えないことを案内します。
- **公開デモのサーバーは無料プラン**: 15 分アクセスがないと止まり、次のアクセスで起動し直します。画面は最大 120 秒、3 秒おきに確認し直しながら待ち、その間は「サーバー起動中…」と表示します。

## アーキテクチャ

```
src/
├── engine/          # ゲームロジック（UI 非依存・純粋関数）
│   ├── cards.ts       カード表現（0..51 の整数）
│   ├── evaluator.ts   役判定（ビットマスク＋テーブル）
│   ├── equity.ts      全列挙 / モンテカルロのエクイティ計算
│   ├── range.ts       169 クラス・レンジ表記のパーサ
│   └── rng.ts         シード付き乱数（テストの再現性）
├── game/            # CPU 対戦（ゲームエンジン・CPU 戦略・レンジ推定と EV 計算）
├── solver/
│   ├── cfr.ts         汎用 CFR+ / DCFR とベストレスポンス
│   ├── kuhn.ts        検証用の Kuhn ポーカー
│   ├── postflop.ts    ターン・リバーのベクトル化 CFR
│   └── pushfold.ts    行列形式の Push/Fold ソルバー
├── workers/         # Web Worker と型付き RPC
├── api/             # Rails API のクライアント
├── ui/              # React コンポーネント
└── guides.ts        # 解説ページの一覧（題名・説明文・共通部品）

guide/               # 検索から来た人向けの解説ページ（静的 HTML。1 フォルダ 1 ページ）

backend/             # Ruby on Rails 8（API モード）
├── app/models/        User / HandRecord / Decision / VisitCount
├── app/controllers/api/  認証・ハンド保存・成績・復習の API
├── app/services/      集計クエリ（StatsQuery）、AI コーチ（Coach::Facts / Check / Explainer）
├── db/migrate/        テーブル定義とインデックス
└── spec/              RSpec（モデル・リクエスト）
```

## 動かし方

### フロントエンドだけ（ログイン・成績分析なし）

```bash
npm install
npm run dev        # http://localhost:5173
npm test           # テスト
npm run lint       # 書き方のチェック（ESLint）
npm run build      # 本番ビルド（dist/）
npm run bench      # 役判定のベンチマーク
npm run gen:equity # エクイティ行列の再生成（数分）
npm run threads    # Threads への投稿の練習モード（投稿はしない。docs/threads.md）
```

### Rails バックエンドも動かす（Docker）

Ruby や PostgreSQL のインストールは不要です。Docker だけあれば動きます。

```bash
docker compose up -d                 # PostgreSQL と Rails API を起動（初回は数分）
npm run dev                          # http://localhost:5173（/api は Rails に転送）
docker compose exec api bin/rails db:seed   # デモユーザーを作成（任意）
docker compose exec -e RAILS_ENV=test api bundle exec rspec   # バックエンドのテスト
```

AI コーチを使うときは、Claude API のキーを環境変数で渡して起動します（キーは [Claude Console](https://platform.claude.com/) で発行）。

```bash
ANTHROPIC_API_KEY=sk-ant-... docker compose up -d
docker compose exec api bin/rails coach:eval   # AI コーチの精度を測る（API の料金がかかります）
```

### サーバーに公開する（Render ＋ Neon、どちらも無料プラン）

- **データベース**: [Neon](https://neon.com/) で Postgres を作り、接続文字列（コネクションプーリングなしの `postgresql://...?sslmode=require`）を控える。
- **Rails API**: [Render](https://render.com/) の「New → Blueprint」でこのリポジトリを選ぶと、[render.yaml](render.yaml) のとおりに [backend/Dockerfile](backend/Dockerfile) でビルドされる。`DATABASE_URL` に Neon の接続文字列を入れる（`SECRET_KEY_BASE` は自動生成）。起動のたびに `db:prepare` でマイグレーションを当てる。
- **画面**: GitHub のリポジトリの Settings → Variables に `API_URL`（Render の URL）を入れると、GitHub Pages 版がその API を使う。CORS は `FRONTEND_ORIGIN`（GitHub Pages のオリジン）1 つだけを許可する。
- Render の無料プランは 15 分アクセスがないと止まるので、最初のアクセスは起動に 1 分ほどかかる（画面は最大 120 秒待つ）。

### GitHub Codespaces で動かす

リポジトリの「Code」→「Codespaces」→「Create codespace on main」を押すと、ブラウザ上の開発環境でフロントエンドと Rails が自動で起動します（[.devcontainer](.devcontainer)）。追加のサービス登録は不要です。

## AI を使った開発

このアプリは、AI（Claude Code）と一緒に作っています。

- **分担**: 何を作るか、いつ公開するかは作者が決め、コードとテストの多くは AI が書いています。AI と作ったコミットには `Co-Authored-By: Claude` を付けています。
- **確認**: AI が書いたコードも、テスト・型チェック・ESLint・機密情報の検査を CI で通してから `main` に取り込みます。計算は、上の「正しさの検証」のとおり、理論値や既知の厳密値と照合します。
- **機密情報**: API キーなどはリポジトリに置かず、環境変数か GitHub の Secrets で渡します。

## 技術スタック

- **フロントエンド**: TypeScript (strict) / React 18 / Vite / Vitest / React Testing Library / ESLint / Web Workers
- **バックエンド**: Ruby 3.3 / Ruby on Rails 8（API モード）/ PostgreSQL 16 / RSpec / FactoryBot / Claude API（anthropic gem）
- **インフラ**: Docker Compose / GitHub Codespaces / GitHub Actions（フロント・バックエンドの CI と GitHub Pages への自動デプロイ）/ Render（Rails API）/ Neon（PostgreSQL）

## 今後の展望

- フロップから解くソルバー（今はターンから）
- WebAssembly（Rust）による役判定の高速化
- 3 人以上の Push/Fold（ICM 対応）

## 参考文献

- M. Zinkevich et al., *Regret Minimization in Games with Incomplete Information*, NeurIPS 2007
- O. Tammelin, *Solving Large Imperfect Information Games Using CFR+*, 2014
- N. Brown, T. Sandholm, *Solving Imperfect-Information Games via Discounted Regret Minimization*, AAAI 2019
- H. W. Kuhn, *A Simplified Two-Person Poker*, 1950

## License

MIT
