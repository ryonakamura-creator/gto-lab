# Threads への自動投稿

ポーカーの問題と答え（7 問、14 件）を、1 日 1 件ずつ Threads に投稿する。Threads の公式 API だけを使い、返信・いいね・フォローは自動にしない。

## しくみ

- 毎日 20:17 ごろ（日本時間）に、GitHub Actions（`.github/workflows/threads.yml`）が `scripts/threads/` を動かす
- どこまで出したかは保存せず、**Threads にある自分の投稿を読んで決める**。失敗した日があっても続きから出せて、手で投稿した分も数えられる
- 同じ日に 2 件は出さない。一覧を読めないときは、何も投稿しない
- 答えは、その問題を引用して投稿する
- 失敗すると GitHub の実行が赤になる（GitHub の通知設定がオンならメールも届く）
- 全部出し終わると、何も投稿せずに終わる

## 練習モード

投稿はしない。

```
npm run threads
```

鍵がないときは 14 件の中身を、鍵があるときはアカウントを読んで「次に出すもの」を見せる。GitHub では Actions → Threads → Run workflow で「練習」を選ぶ。

## 準備

Meta の画面は変わることがある。最新の手順は公式の [Get started](https://developers.facebook.com/docs/threads/get-started)。

1. Threads のアカウントを作り、プロフィールに「問題は自動で投稿しています」と書く。投稿は公開にする
2. [Meta for Developers](https://developers.facebook.com/) に登録し、アプリを作る。使い道は Threads API を選び、権限に `threads_basic` と `threads_content_publish` を入れる
3. アプリの役割（App roles）で、自分のアカウントを Threads テスターに追加し、Threads の設定の「ウェブサイトのアクセス許可」で承認する。自分のアカウントに投稿するだけなら、審査はいらない
4. ユースケースの設定で、OAuth のリダイレクト URI に `https://ryonakamura-creator.github.io/gto-lab/` を登録する
5. `npm run threads:login` を実行する。60 日使える鍵を作り、GitHub の Secrets の `THREADS_ACCESS_TOKEN` と、Variables の `THREADS_USERNAME`（違うアカウントの鍵を入れたときに止めるため）に登録する。鍵は画面にもファイルにも出さない
6. 「練習」で動かして、アカウント名と次の投稿を確かめる

## 固定ポスト

`npm run threads -- --pin` で中身を見られる。出すときは、Run workflow で「固定ポスト」を選ぶ。もう出していれば、何もしない。プロフィールへの固定は API でできないので、Threads の画面で行う。

## 始める・止める

- 始める: Variables に `THREADS_LIVE` を `on` で登録する
- 止める: `THREADS_LIVE` を消す（または `off` にする）

鍵は 60 日で切れる。14 件なら足りるが、投稿を足して続けるときは `npm run threads:login` で作り直す。

## 投稿を足す

`scripts/threads/posts.ts` に書き、画像（PNG か JPEG、8MB まで）を `public/social/` に置く。`npm test` で、文の長さと目印の重なりを確かめられる。画像はサイトの公開後に使えるようになる。
