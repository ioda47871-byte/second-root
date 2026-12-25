# 店舗サイトの納品の標準手順（お客様名義の構成、Sveltia CMS + Additions + Cloudflare Pages）

- 位置づけ: Issue #380（DEV-380）。**社内の標準案**。契約・範囲は案件ごとに決める（この文書は約束ではない）。お客様の名前は書かない。
- **2026-12-23 オーナー決定: 使う CMS は Sveltia CMS**（[`image-first-production-flow.md`](image-first-production-flow.md) §3.6）。**サインインは ID とパスワード（Additions、2 段階認証なし）**も同じ日のオーナー決定。条件は、契約の前に顧客へ 2 段階認証が無いことを説明する、長いパスワード（全員。4.5・4.8）、管理者 2 人（§1）。2 段階認証が必須の顧客には GitHub でのログインを使う方針だが（[`cms-auth-choice.md`](cms-auth-choice.md) の案 2）、書き出しの道具・手順・試験がまだ無い。用意できるまで、その顧客とは契約しない（当方の整理）。下の手順の細部は、これまでどおり社内の標準案。【未試験】の印は、この決定では消えない。
- 状態（2026-11-29）: 架空の店の試験（[`cms-live-trial-results.md`](cms-live-trial-results.md)、以下「記録」）で通った手順と、まだ試していない手順が混ざる。各段に印を付ける。
  - **【試験済】** 記録の行で確かめた（試験はオーナーの Organization `sr-cms-trial` とオーナーの Cloudflare アカウントで行った。**お客様名義の口座での実施はまだ**）。
  - **【未試験】** 文書・ソース・ローカルの試験だけ。
- 背景: 方式の選択 [`cms-auth-choice.md`](cms-auth-choice.md)、Additions の評価 [`cms-sveltia-additions-evaluation.md`](cms-sveltia-additions-evaluation.md)（以下「評価書」）、Additions の試験の手順 [`cms-additions-trial-steps.md`](cms-additions-trial-steps.md)（以下「試験手順」）、構築の設定の正本 `experiments/pages-cms/delivery-template/README.md`。

## 0. 原則

1. **お客様の口座に最初から作る**。Second Root の名義で資源を作らない。Cloudflare の規約は第三者のための登録を禁じる（§2.2.1(a)、[`cms-auth-choice.md`](cms-auth-choice.md) §7）ので、アカウントはお客様が自分で作る。Additions の Worker と Durable Object を別のアカウントへ移す方法は未確認（評価書 §5.4）なので、作り直しを避ける。
2. **Second Root は最小の権限のメンバーとして入り、引き渡しで抜ける**。既定では何も残さない（§8）。
3. **秘密（`ADMIN_SECRET`・パスワード）はチャット・ファイル・スクリーンショット・issue に書かない**。パスワード管理アプリだけに入れる（試験手順の「秘密の扱い」）。
4. **検索に出すのは内容の承認の後**（`seo.indexing: "off"` が既定）。

## 1. 事前に決めること（お客様と）

| 項目 | 標準 |
|---|---|
| GitHub の名義 | お客様の Organization（持ち主はお客様）。個人アカウントでも可。GitHub の規約は無料の個人アカウントを 1 人 1 つに限る（記録: 環境） |
| Cloudflare の名義 | お客様のアカウント（お客様が作る） |
| Google（Search Console・ビジネスプロフィール） | お客様の Google アカウント（[`seo-standard.md`](seo-standard.md) §7・§8） |
| ドメイン | 使うならお客様の名義（費用は [`cms-running-costs.md`](cms-running-costs.md)） |
| CMS のログイン | ID とパスワード。**2 段階認証が無いことを契約の前に説明する**（オーナー決定 2026-12-23）。必須と言われたら、契約の前に止めてオーナーに相談する（GitHub でのログインは道具・手順・試験がまだ無い） |
| 管理者 | **2 人**（互いにパスワードを戻せる）。編集者の人数 |
| 2FA | GitHub と Cloudflare の持ち主のアカウントで有効にし、復旧用コードを保管（評価書 §7 の 1、[`cms-auth-choice.md`](cms-auth-choice.md) §8 の 3） |

## 2. GitHub（お客様の Organization）

| # | 手順 | 状態 |
|---|---|---|
| 2.1 | お客様が Organization を作り、Second Root を最小の権限で招く | 【試験済】の形は Organization（オーナーの持ち物）。お客様名義では【未試験】 |
| 2.2 | 非公開（private）の repo を作り、`export-delivery.ts` で書き出した納品用 repo を push（`--sveltia-repo <owner/repo> --sveltia-additions-url <Worker URL>`） | 【試験済】（記録: 初回の公開、案 B の準備） |
| 2.3 | 納品時の項目の id が UUID であること（`migrate-ids`）。`job-1` 形式だと Pages CMS で保存できない | 【試験済】（記録: UUID 修正の反映） |

## 3. Cloudflare Pages（お客様のアカウント）

| # | 手順 | 状態 |
|---|---|---|
| 3.1 | Workers & Pages → Create → Pages → Connect to Git → GitHub。GitHub App「Cloudflare Workers and Pages」は **Only select repositories でサイトの repo だけ** | 【試験済】（記録: 環境の GitHub App） |
| 3.2 | 設定: Framework None／Build `npm ci && npm run build`／出力 `dist`／Root 空／`SKIP_DEPENDENCY_INSTALL=1`／Node は `.node-version`（22.23.4）／秘密なし | 【試験済】（記録: 環境の構築） |
| 3.3 | 本番の枝 `main`、プレビューは無効（Preview branch: None） | 【試験済】（記録: 環境） |
| 3.4 | 最初の構築の成功を確かめる。`site.config.json` の `seo.indexing` は `"off"` のまま | 構築は【試験済】。SEO の点検（`seo-check.ts`）が実環境の構築で動くことは【未試験】 |
| 3.5 | **Web Analytics は Pages のワンクリック（Metrics → Enable）を使わない**。お客様の同意の後、`site.config.json` の `analytics.cloudflare` に token と `consent: true` を入れる（`analytics.ts`）。ワンクリックは同意の検査を通らずに断片を入れる | 【未試験】（ローカルの試験だけ） |

## 4. Sveltia CMS Additions（お客様の Cloudflare に Worker）

| # | 手順 | 状態 |
|---|---|---|
| 4.1 | `ADMIN_SECRET` を作る（`openssl rand -base64 32`、32 文字以上）。お客様（店の持ち主）がパスワード管理アプリに保管 | 【試験済】（記録: 案 B の準備） |
| 4.2 | 公式の setup の頁の Deploy ボタン → Worker・Durable Object・小さな repo がお客様の側にできる。Worker → Domains で `workers.dev` の Production を有効に | 【試験済】（試験手順の前提 B1） |
| 4.3 | **Deploy の直後、ウィザードの前に、写しの repo の `package.json` の `@sveltia/cms-additions` を最新版に上げる**（2026-12-25 時点 `1.5.0`。2026-11-28 の試験では `1.0.2`。テンプレートは `1.0.0` 固定で、1.0.0 は共有の IP から未認証で GitHub に問い合わせ、403 で止まる）。Workers Builds の Deploy の成功を待つ。`wrangler.jsonc` は触らない | 【試験済】（記録: Additions のセットアップ、[`cms-additions-rate-limit.md`](cms-additions-rate-limit.md) §5・§6） |
| 4.4 | サイトの repo に、`admin/config.yml`（`auth_type: additions`・`base_url`）と CSP（`wasm-unsafe-eval`、Worker の `https://`・`wss://`、`form-action https://github.com`）が入っていること。`site.config.json`・`site/sveltia-config.ts` と一緒に上げる（構築が照合する） | 【試験済】（記録: 案 B の準備、試験手順 §1） |
| 4.5 | `https://<サイト>/admin/` を**本番のホスト名で**開き、Use Admin Secret → 最初の admin を作る（パスワードは乱数 16 文字以上） | 【試験済】（記録: 案 B の準備） |
| 4.6 | ウィザードで GitHub App を作る。作る前に権限を見比べる（Contents R/W・Metadata R・Pull requests R/W・Commit statuses R・Organization Members R）。違えば止まる。Install は **Only select repositories でサイトの repo だけ** | 作成と導入は【試験済】（記録: iPhone の保存の成功はこの App による）。権限の画面の照合の記録は記録に無い |
| 4.7 | Administration: Domains はサイトのホスト名 **1 行だけ**（`*.pages.dev` などワイルドカードを入れない）。「Allow signing in with GitHub」は無効のまま | 【未試験】（試験手順 §4。記録に結果の行が無い） |
| 4.8 | 2 人目の admin と編集者（editor）を作る。**本人が決めるパスワードも 4.5 と同じ乱数 16 文字以上**にし、パスワード管理アプリに入れてもらう（2 段階認証が無いため。道具の下限は 12 文字）。GitHub username は空。仮パスワードは 1 回だけ出る → お客様の管理者が本人に渡す | 【未試験】（試験手順 §5） |
| 4.9 | 編集者の権限で iPhone の Safari と Brave から写真つきで保存。HEIC の写真も | **【未試験】**（成功は admin のアカウントだけ、記録） |
| 4.10 | 利用者の試験: editor に管理画面が出ない、viewer が保存できない、Disable で即使えない、Reset Password で全端末からサインアウト | 【未試験】（試験手順 §6.3） |
| 4.11 | **CMS の部品の更新は、お客様に頼まれたときだけ、都度の有料で Second Root が行う**（オーナー決定 2026-12-23。月額の保守契約は今は設けない。料金は毎回見積もる）。頼まれないときにどうなるかを、契約の前に説明して書面に残す: ① Additions（`@sveltia/cms-additions`・`wrangler`）は、お客様が自分の GitHub で Dependabot の PR をマージすれば上がる（店の人には難しいと見込む。評価書 §5.1） ② Sveltia CMS の本体は、版と SRI が `site/sveltia-config.ts` に固定され、`admin/index.html` だけを変えると構築が止まる（`SVELTIA_CONFIG_CHANGED`）。**CMS の画面からは更新できず、両方のファイルを合わせて直せる技術者（Second Root か、お客様が頼むほかの制作者）の作業が要る。誰かが作業するまで、安全の修正も届かない**。重大な安全上の問題を知ったときは、当方から知らせて、更新するかをお客様に選んでもらう（当方の案。オーナーの決定はまだ無い） | 担当は決定。更新の作業そのものは【未試験】 |

## 5. 検索・Google（お客様の名義）

| # | 手順 | 状態 |
|---|---|---|
| 5.1 | 内容の承認まで `seo.indexing: "off"`（全頁 noindex・sitemap なし。robots.txt は Disallow しない） | 実装済み・ローカルの試験だけ【未試験】（PR #406） |
| 5.2 | 承認の後、`seo.indexing: "on"` と `seo.siteUrl`（正規のホスト）。独自ドメインなら `*.pages.dev` から 301（Cloudflare の設定の方法は未確認、seo-standard §13） | 【未試験】 |
| 5.3 | Search Console: **お客様の Google アカウントが確認済みの所有者**。独自ドメインならドメイン プロパティ（DNS の TXT）、`pages.dev` なら URL プレフィックス（HTML タグ）。Second Root は委任の所有者かフル ユーザーまで。自分のトークンで確認済みの所有者にならない | 【未試験】（[`seo-standard.md`](seo-standard.md) §7.3・§7.4） |
| 5.4 | Google ビジネスプロフィール: お客様が作り・確認し・管理する。店名・住所・電話をサイトと同じ表記に | 【未試験】（同 §8） |

## 6. 問い合わせ

- 段階 1（電話・LINE のリンク・mailto）を標準にする。実装は PR #415（2026-11-29 マージ、`inquiry.ts`）。お客様が `content/shop.json` の電話・メール・LINE の ID を CMS で入れる。実環境では【未試験】
- 段階 2（フォーム）は個別承認と試験の後（[`seo-keyword-and-inquiry-standard.md`](seo-keyword-and-inquiry-standard.md) §3.2）。

## 7. 引き渡しの点検表

| ☐ | 項目 |
|---|---|
| ☐ | GitHub の Organization とサイトの repo・Additions の写しの repo・GitHub App の登録の持ち主がお客様 |
| ☐ | Cloudflare の Pages プロジェクトと Worker がお客様のアカウント |
| ☐ | `ADMIN_SECRET` をお客様だけが保管（Second Root の手元に残っていない） |
| ☐ | admin が 2 人いて、互いに Reset Password できることを確かめた |
| ☐ | CMS に 2 段階認証が無いことを契約の前に説明した。全員が乱数 16 文字以上のパスワードを使うと確かめた（値は聞かない） |
| ☐ | 編集者がスマートフォンで保存し、公開の頁に出ることを確かめた |
| ☐ | GitHub App の範囲が両方とも「サイトの repo だけ」 |
| ☐ | Additions の Domains がサイトのホスト名だけ、GitHub でのサインインは無効 |
| ☐ | Additions が最新版。公開後の修正と部品の更新は都度の有料であること（**公開後 30 日の、当方の不具合・表示崩れ・合意した仕様との違い・誤字は無料**）と、4.11 の①②を契約の前に説明した |
| ☐ | `seo.indexing` が承認の内容どおり（承認前なら `"off"`） |
| ☐ | Search Console の確認済みの所有者がお客様。Second Root の確認用トークンがサイト・DNS に無い |
| ☐ | Web Analytics はお客様の同意がある場合だけ（ワンクリックは無効） |
| ☐ | 戻し方の文書（[`cms-incident-recovery.md`](cms-incident-recovery.md)）と、お客様向けの手引き（[`seo-customer-manual.md`](seo-customer-manual.md)、範囲の欄は契約に合わせて直した版）を渡した |

## 8. Second Root が持つもの・外すもの

- **既定: 何も持たない**。月額の保守契約は今は設けない（オーナー決定 2026-12-23）ので、引き渡しで全件外す。都度の作業を頼まれたときと、公開後 30 日の無料の修正をするときは、お客様に最小の権限を一時的に付けてもらい、終わったら外す（当方の整理）。
- 外すもの（引き渡しの日に、お客様と一緒に画面で確かめる）:
  1. GitHub の Organization のメンバー（Second Root のアカウント）。
  2. Cloudflare のアカウントのメンバー。
  3. Additions の Second Root 用の利用者（作っていれば Delete）。
  4. Search Console の Second Root（委任の所有者・ユーザー）と、Second Root の確認用トークン（[`seo-standard.md`](seo-standard.md) §7.4）。
  5. Google ビジネスプロフィールの Second Root の権限（付けていれば）。
  5a. LINE 公式アカウントの権限管理のメンバー（Second Root、付けていれば。[`line-official-account-standard.md`](line-official-account-standard.md) §6）。
  6. 手元の写し（書き出した納品用 repo の作業用の写し、ZIP、メモ）。秘密は最初から持たない。
- `ADMIN_SECRET` を Second Root が預かるかは決める必要がある。持たないほうが安全、持たないと復旧の手伝いができない（評価書 §2.3）。標準は**持たない**。
