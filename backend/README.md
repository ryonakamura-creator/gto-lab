# GTO Lab — Rails API

GTO Lab の CPU 対戦で打ったハンドを保存し、苦手な場面の集計と復習クイズを提供する API です。
全体の説明・設計の意図はリポジトリ直下の [README](../README.md) を見てください。

## 動かし方

Docker だけで動きます（リポジトリ直下で実行）。

```sh
docker compose up -d                                          # PostgreSQL と API（http://localhost:3000）
docker compose exec api bin/rails db:seed                     # デモユーザー（開発環境のみ）
docker compose exec -e RAILS_ENV=test api bundle exec rspec   # テスト
```

## エンドポイント

すべて `/api` 以下。ログインが必要なものは `Authorization: Bearer <token>` を付けます。

| メソッド | パス | 内容 | ログイン |
|---|---|---|---|
| GET | `/health` | 死活確認（DB への接続も確認） | 不要 |
| POST | `/signup` | ユーザー登録。トークンを返す | 不要 |
| POST | `/login` | ログイン。トークンを返す（3 分間に 10 回までのレート制限） | 不要 |
| GET | `/me` | 自分のユーザー情報 | 必要 |
| POST | `/me/deletion` | 退会。パスワードを確かめて、アカウントと全データを消す | 必要 |
| POST | `/hands` | 1 ハンドとその中の判断をまとめて保存（1 トランザクション） | 必要 |
| GET | `/hands` | 自分のハンド履歴 | 必要 |
| GET | `/stats` | 場面ごとの成績（判断数・ミス率・平均損失）と推移 | 必要 |
| GET | `/reviews` | 今日復習するミスの一覧（未復習のものと、次の出題日が来たもの） | 必要 |
| PATCH | `/reviews/:id` | 答え合わせをして、次の出題日を決める | 必要 |

## 構成

| 場所 | 役割 |
|---|---|
| `app/models/decision.rb` | 送られた EV の一覧から、最善手・損失・評価・場面の種類をサーバー側で導出 |
| `app/services/stats_query.rb` | 苦手な場面の集計（`GROUP BY` で PostgreSQL に任せる） |
| `app/controllers/application_controller.rb` / `app/models/user.rb` | Bearer トークンの認証（`generates_token_for` で発行し、パスワードを変えると失効） |
| `db/migrate/` | `users` → `hand_records` → `decisions`。2〜6 人対戦に合わせて人数・ポジションの列を追加 |
| `spec/` | RSpec + FactoryBot（認証、保存のロールバック、集計、他人のデータに触れないこと） |
