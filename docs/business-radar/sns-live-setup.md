# Business Radar：Threads の接続試験の手順（本人が行う操作）

PR #446 の SNS 検索を、**自分の PC のローカル開発サーバーだけ**で Threads の実データにつなぐ手順。Vercel（本番・プレビュー）、本番ビルド、localhost 以外からのアクセスでは、コードが実データの検索を拒否する。
X は Threads の試験のあとに別途行う（課金を伴うため別の承認）。Instagram は実データに対応していない。

★は本人にしかできない操作。それ以外は Claude が下書き・確認する。

## 0. 試験の前提

- 試験で使える検索は、Second Root の「ホームページ制作の依頼」「サイトの更新・リニューアル」「Web制作の協力会社募集」の3つだけ（開業・移転の告知と BonitoWorks は架空データのみ）
- 審査で `threads_keyword_search` が承認されるまで、検索で返るのは**自分の投稿だけ**。最初の試験は「つながること」と「エラーの出方」の確認になる
- 認証情報は PC（WSL）のリポジトリ直下の `.env.local` にだけ書く（`.env*` は Git の対象外）。チャット、Crosswalk、スクリーンショットには貼らない
- 試験は1回ずつ、開発サーバー1つで行う。結果は保存されない

## 1. Meta の開発者アプリを用意する（約20分）

| # | 操作 | 内容 |
|---|---|---|
| 1 | ★ developers.facebook.com に Facebook アカウントでログインし、開発者として登録する | 電話番号などの確認がある |
| 2 | ★「アプリを作成」→ ユースケース「Threads API にアクセス」 | アプリ名：`Second Root Lead Research (internal)`、連絡先メール |
| 3 | ★ ユースケースの設定で権限を追加 | `threads_basic` と `threads_keyword_search` だけ。投稿・返信・インサイトは追加しない |
| 4 | ★「アプリの役割」→ 自分の Threads アカウント（Second Root）を Threads テスターに招待 | |
| 5 | ★ Threads のアプリまたは Web の設定 →「ウェブサイトの許可」で招待を承諾 | |
| 6 | ★ ユースケースの設定画面のトークン生成ツール（User Token Generator）でトークンを作る | 画面の表記に合わせる。表示されたトークンは、そのまま次の手順で `.env.local` に貼る。短期（1時間）か長期（60日）かを Claude に伝える（トークン自体は送らない） |

## 2. ローカルで接続試験をする（約10分）

| # | 操作 | 内容 |
|---|---|---|
| 1 | ★ PC の WSL で、リポジトリを PR #446 のブランチにする | `git fetch origin && git switch feat/business-radar-sns`（Claude Code に頼んでもよい） |
| 2 | ★ リポジトリ直下の `.env.local` に2行を足す | `RADAR_SNS_LIVE=1` と `THREADS_ACCESS_TOKEN=（手順1-6のトークン）` |
| 3 | ★ 開発サーバーを起動する | `npm run dev`。本番ビルド（`npm run start`）では実データは動かない |
| 4 | ★ ブラウザで `http://localhost:3000/admin/sales/radar/sns` を開き、管理者でログイン | IP アドレスや別の名前ではなく localhost で開く |
| 5 | ★ 画面上部に「実データの検索の設定があります」と出ることを確認し、Threads・「ホームページ制作の依頼」で1回だけ検索 | |
| 6 | ★ 結果を Claude に伝える | 伝えるのは、エラーの文言か、「受信 n 件・候補 n 件」の件数だけ。投稿の本文やアカウント名は伝えない |
| 7 | ★ 開発サーバーの出力（ターミナル）に投稿の本文が出ていないかを見る | 出ていたら Claude に知らせる |
| 8 | ★ 試験が終わったら `.env.local` の `RADAR_SNS_LIVE=1` の行を消すか、先頭に `#` を付ける | 実データの検索が止まる |

結果の見方：
- 「受信 0 件」や自分の投稿だけ：審査前として正常
- 「検索できませんでした（400 など）」：権限・トークンの問題。数字を Claude に伝える
- 「実データの検索はローカル（localhost）からだけ使えます」：手順2-4の URL を確認する

## 3. 公開投稿を検索するための審査（接続試験のあと）

1. Claude が、審査担当者が試せる試験環境（架空データとは別に、審査用の最小構成）と画面収録の台本を用意する
2. ★ Meta の画面で `threads_keyword_search` の審査を申請し、説明文を貼る（下の最新版を使う。以前の資料の、保存・削除を約束する旧版は使わない）
3. ★ 求められたらビジネス認証の書類を出す

### 審査の説明文（最新版、英語）

> Second Root is a small web design business in Japan. We use threads_keyword_search only for our own sales prospecting, in an internal admin tool used by people with a role on this app.
>
> A team member manually runs a few keyword searches to find public posts in which a business explicitly asks for help with creating or updating its website, or announces that it is looking for web production partners. Results are displayed temporarily on screen and are not stored: closing the page discards them. Posts that are not a business's own explicit request (for example, posts by private individuals, third-party mentions, closed recruitments) are discarded on the server and are never shown; only anonymous counts are kept on screen. A person opens the original post to confirm it before contacting the business through its own official contact channel. We never send automated messages, replies, likes or follows, we do not send Threads data to any external AI service, and we do not sell, share or build profiles from Threads data.
>
> This submission covers our own internal use only. We may consider a service for our small business clients in the future, but we will not offer it unless Meta confirms it is permitted and any required review, including Tech Provider verification, is completed.

## 今回の承認に含まれないこと

実 API の有効化（上の手順を本人が行うこと自体は本人の判断）、X の課金、アカウント登録の代行、認証情報の発行の代行、DB 変更、マージ、本番反映、自動巡回、営業送信。
