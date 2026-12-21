# ♠ GTO Lab — Poker Nash Solver

[![CI](https://github.com/ryonakamura-creator/gto-lab/actions/workflows/ci.yml/badge.svg)](https://github.com/ryonakamura-creator/gto-lab/actions/workflows/ci.yml)

**デモ: https://ryonakamura-creator.github.io/gto-lab/**

ポーカーの GTO（ゲーム理論最適）戦略を、**外部ライブラリなしでゼロから実装した** CFR ソルバーで計算し、学習できる Web アプリです。
役判定エンジン・エクイティ計算・ナッシュ均衡ソルバー・トレーナーをすべて TypeScript で書き、正しさを数学的に検証できる形でテストしています。
バックエンドは **Ruby on Rails（API モード）+ PostgreSQL** で、ログインしたユーザーの全ハンドを保存し、苦手な場面の分析と復習問題を提供します。

![Solver](docs/screenshot-solver.jpg)

## 機能

| 画面 | 内容 |
|---|---|
| **CPU対戦** | CPU とヘッズアップのノーリミットホールデムを最後までプレイ。自分の番ごとに**全アクションの EV**、CPU の**推定レンジ**、推定レンジに対する勝率、ポットオッズを表示。「答え合わせ」モードでは行動後に最善手と損失を表示し、ハンド終了後に全判断を振り返れる |
| **成績分析**（Rails） | ログインすると CPU 対戦の全ハンド・全判断をサーバーに保存。場面の種類（「BB でオープンに対して」「リバーでベットに対して」など）ごとに EV の損失を SQL で集計し、**伸びしろの大きい順に苦手な場面**を表示。ミスした場面を損失の大きい順に**復習問題**として出し直す |
| **ソルバー** | ヘッズアップ Push/Fold のナッシュ均衡を、任意のスタック・アンティで計算。13×13 グリッドで混合戦略・各アクションの EV を表示し、exploitability の収束をグラフ化 |
| **トレーナー** | ランダムなハンド・スタック・ポジションで出題。GTO との EV 差（bb）で採点し、成績をローカルに保存。キーボード操作（F / J / Space）対応 |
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

### 2. CPU 対戦の EV 計算（[src/game](src/game)）
- **ゲームエンジン**（[holdem.ts](src/game/holdem.ts)）: ブラインド、ミニマムレイズ、オールイン時の返却、ランアウトまでを純粋関数の状態機械で実装。チップは 1bb = 100 の整数で扱い、ランダムな 300 ハンドでチップ総量が保存されることをテスト。
- **レンジ推定（ベイズ更新）**（[ev.ts](src/game/ev.ts)）: CPU が取り得る 1,326 通りの手札それぞれについて「その手札ならこれまでの行動をとる確率」を掛け合わせ、相手のレンジを推定。CPU の本当の手札は一切使わない。
- **ロールアウト + 共通乱数法**: 推定レンジから相手の手札を引き、各アクションのあとハンドの最後までを 2,500 回シミュレーション。全アクションで同じ乱数列を使うことで、アクション間の EV 差の分散を下げている。1 場面あたり約 0.5 秒（Web Worker 上）。
- **CPU 戦略**（[cpu.ts](src/game/cpu.ts)）: 手の強さとポットオッズ・ベットサイズから確率的に行動。パラメータは [scripts/tune-cpu.ts](scripts/tune-cpu.ts) のセルフプレイで調整し、ボタン側の有利さが現実的な範囲（約 +0.2bb/hand）に収まるようにした。
- 表示する EV は「GTO の EV」ではなく**この CPU を相手にした場合の EV**です。CPU には癖があるので、それを突く手が最善になることもあります。

### 3. Rails バックエンド（[backend](backend)）
- **計算はブラウザ、データの保存と分析はサーバー**と役割を分けた構成。重い EV 計算はクライアント（Web Worker）で行い、Rails は計算結果を受け取って保存・集計する。サーバーがない GitHub Pages 版でも、成績分析以外はすべて動く。
- **認証**: `has_secure_password`（bcrypt）と Rails 8 の `generates_token_for` による Bearer トークン。パスワードを変更すると古いトークンは自動で無効になる。ログイン API には `rate_limit` で総当たり対策。
- **データ設計**: `users` → `hand_records` → `decisions`。1 ハンドと全判断を 1 トランザクションで保存し、1 つでも不正なら丸ごと保存しない。最善手・損失・場面の種類・評価はクライアントの申告ではなく**サーバー側で計算**して保存する（[decision.rb](backend/app/models/decision.rb)）。
- **集計は DB 側で**: 苦手な場面の集計は `GROUP BY` と集計関数で PostgreSQL に任せる（[stats_query.rb](backend/app/services/stats_query.rb)）。よく使う検索には複合インデックスと、「未復習のミス」だけを対象にした**部分インデックス**を張っている。
- **テスト**: RSpec + FactoryBot で 18 個。認証、トークン失効、トランザクションのロールバック、集計の正しさ、**他人のデータに触れないこと**を確認。

### 4. 高速な役判定（[evaluator.ts](src/engine/evaluator.ts)）
- カードを整数（`rank*4+suit`）で表し、スートごとの 13bit マスクと事前計算したストレート表で判定。ホットループでメモリ確保ゼロ。
- **約 400 万ハンド/秒**（7 枚、Node.js、シングルスレッド。`npm run bench`）。

### 5. 計算を UI から分離
- 重い計算はすべて **Web Worker** 上で実行し、Promise ベースの RPC（[client.ts](src/workers/client.ts)）で呼び出し。進捗をストリーミングし、解はメモ化してトレーナーで再利用します。

### 6. 事前計算パイプライン
- 169×169 のプリフロップ・エクイティ行列は [scripts/gen-preflop-equity.ts](scripts/gen-preflop-equity.ts) で生成（各ペア 12,000 サンプル、最大標準誤差 0.46%）。[scripts/verify-equity.ts](scripts/verify-equity.ts) で全列挙の厳密値と突き合わせて検証できます。

## 正しさの検証（テスト）

フロントエンドは `npm test` で 34 個、バックエンドは RSpec で 18 個のテストが走り、GitHub Actions で毎回実行しています（ゲームエンジン・CPU・EV 計算、用語集のリンク切れ検出を含む）。数値の「それっぽさ」ではなく、**理論値・既知の厳密値との一致**を確認しています。

| 対象 | 検証内容 |
|---|---|
| 役判定 | 5 枚の全 **2,598,960 通り**を判定し、役ごとの出現数が教科書の値と完全一致 |
| エクイティ | AsAh vs KsKh の全列挙（1,712,304 ボード）が **82.64%**、モンテカルロが厳密値の 4σ 以内 |
| CFR | Kuhn ポーカーのゲーム値が解析解 **−1/18** に一致し、戦略が既知の均衡族（α ∈ [0, 1/3]）に収まる |
| Push/Fold | 10bb の均衡が既知のチャートと一致、exploitability < 0.05 mbb/hand、スタックが深いほどレンジが狭まる |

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
│   └── pushfold.ts    行列形式の Push/Fold ソルバー
├── workers/         # Web Worker と型付き RPC
├── api/             # Rails API のクライアント
└── ui/              # React コンポーネント

backend/             # Ruby on Rails 8（API モード）
├── app/models/        User / HandRecord / Decision
├── app/controllers/api/  認証・ハンド保存・成績・復習の API
├── app/services/      集計クエリ（StatsQuery）
├── db/migrate/        テーブル定義とインデックス
└── spec/              RSpec（モデル・リクエスト）
```

## 動かし方

### フロントエンドだけ（ログイン・成績分析なし）

```bash
npm install
npm run dev        # http://localhost:5173
npm test           # テスト
npm run build      # 本番ビルド（dist/）
npm run bench      # 役判定のベンチマーク
npm run gen:equity # エクイティ行列の再生成（数分）
```

### Rails バックエンドも動かす（Docker）

Ruby や PostgreSQL のインストールは不要です。Docker だけあれば動きます。

```bash
docker compose up -d                 # PostgreSQL と Rails API を起動（初回は数分）
npm run dev                          # http://localhost:5173（/api は Rails に転送）
docker compose exec api bin/rails db:seed   # デモユーザーを作成（任意）
docker compose exec -e RAILS_ENV=test api bundle exec rspec   # バックエンドのテスト
```

### GitHub Codespaces で動かす

リポジトリの「Code」→「Codespaces」→「Create codespace on main」を押すと、ブラウザ上の開発環境でフロントエンドと Rails が自動で起動します（[.devcontainer](.devcontainer)）。追加のサービス登録は不要です。

## 技術スタック

- **フロントエンド**: TypeScript (strict) / React 18 / Vite / Vitest / Web Workers
- **バックエンド**: Ruby 3.3 / Ruby on Rails 8（API モード）/ PostgreSQL 16 / RSpec / FactoryBot
- **インフラ**: Docker Compose / GitHub Codespaces / GitHub Actions（フロント・バックエンドの CI と GitHub Pages への自動デプロイ）

## 今後の展望

- フロップ以降のサブゲームソルバー（ベットサイズ抽象化＋ベクトル化 CFR）
- WebAssembly（Rust）による役判定の高速化
- 3 人以上の Push/Fold（ICM 対応）

## 参考文献

- M. Zinkevich et al., *Regret Minimization in Games with Incomplete Information*, NeurIPS 2007
- O. Tammelin, *Solving Large Imperfect Information Games Using CFR+*, 2014
- N. Brown, T. Sandholm, *Solving Imperfect-Information Games via Discounted Regret Minimization*, AAAI 2019
- H. W. Kuhn, *A Simplified Two-Person Poker*, 1950

## License

MIT
