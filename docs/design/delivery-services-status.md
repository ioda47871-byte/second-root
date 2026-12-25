# 納品と周辺サービスの現状（CMS・SEO・CSP・Google・ドメイン・LINE・費用）

- 位置づけ: Issue #380（DEV-380）の Track D。**社内の整理**（お客様への約束ではない）。お客様の名前は書かない。
- 作成: 2026-11-30。元にしたのは origin/develop（2ac3183d、#417 まで）の文書と、統合の更新 ZIP の説明（`~/second-root-trial/update-integrated-2026-11-29/` の `はじめにお読みください.md`・`manifest.json`、読むだけ）。
- この文書は**新しい試験をしていない**。実環境の操作・サインイン・ZIP の適用・deploy はしていない。外部の数字は §6 の出典（公式の頁、参照 2026-11-30）だけ。
- LINE 公式アカウントは別の文書 [`line-official-account-standard.md`](line-official-account-standard.md)。

## 0. 印の意味（混ぜない）

| 印 | 意味 | 根拠になるもの |
|---|---|---|
| **(a) 実環境で確認** | 架空の店の実環境の試験（オーナーの試験用 Organization と Cloudflare、`*.pages.dev`）で起きた・確かめた | [`cms-live-trial-results.md`](cms-live-trial-results.md)（以下「記録」）の行 |
| **(b) ローカルだけ** | 実装し、ローカルの試験・構築・ブラウザで確かめた。実環境では動かしていない | PR・`experiments/pages-cms/` の試験 |
| **(c) 未検証** | 文書・ソースからの理解、または手順だけ。試していない | 各社の文書・社内の手順書 |

- お客様名義の口座で行ったものは **まだ 1 つも無い**（(a) もすべてオーナーの試験用の口座）。
- 「(a)」でも、条件が付くものは条件を書く（例: 管理者のアカウントだけ）。

## 1. CMS（Sveltia CMS + Additions + GitHub + Cloudflare Pages）

| 機能 | 印 | 条件・根拠 |
|---|---|---|
| 書き出した納品用 repo の初回の公開（Cloudflare Pages の Git 連携、`npm ci && npm run build`） | (a) | 記録「初回の公開」 |
| 公開されるのは表示中の写真だけ（非公開・未参照の画像は出ない） | (a) | 記録「公開前の確認」 |
| 保存の commit ごとに本番が自動で構築・公開（手作業の deploy なし） | (a) | 記録「CMS から施工実績の説明を編集…」「iPhone（Brave）から…」 |
| 納品時の id を UUID に（`migrate-ids`） | (a) | 記録「UUID 修正の反映」（PR #391） |
| ID・パスワードのログイン（Additions）、`ADMIN_SECRET` でのセットアップ、最初の admin の作成 | (a) | 記録「案 B の準備」 |
| Additions の 403（rate limit）を最新版（1.0.2）で解決 | (a) | 記録、[`cms-additions-rate-limit.md`](cms-additions-rate-limit.md) |
| iPhone（Brave）から写真 3 枚つきで新規登録 → GitHub → 公開 | (a) **管理者のアカウントだけ** | 記録 commit 5709a4a（実行者 `trial-admin`） |
| 公開版の写真: WebP 1920×2560・EXIF/GPS なし・向きの補正 | (a) | 記録「上の写真の公開版の実測」（Claude の道具で測った） |
| GitHub に保存された写真も WebP・EXIF/GPS なし（アップロード前にブラウザで処理） | (a) **ただし ChatGPT 側の解析・オーナー報告。Claude 側の独立の検証はまだ** | 記録「GitHub に保存された画像」 |
| 保存の失敗（Load failed）の後に部分的な保存なし | (a) 1 回だけ | 記録「部分的な保存の有無」 |
| 管理画面の CSP に `'wasm-unsafe-eval'`（PR #398） | (b) 修正はローカルで再現・確認。その後の管理者の iPhone 保存（WebP で保存された）はこの修正と矛盾しないが、修正を狙って確かめた試験ではない | [`cms-sveltia-load-failed.md`](cms-sveltia-load-failed.md) |
| hosted の Pages CMS は約 3.3 MB を超える写真が 413 | (a)（制約として確認） | 記録 STEP 9 |
| 2 人目の admin・editor の作成、editor の権限での保存 | (c) | [`cms-additions-trial-steps.md`](cms-additions-trial-steps.md) §5・§6 |
| iPhone の **Safari** での保存 | (c) | 成功は Brave だけ |
| 本物の **HEIC** の写真 | (c) | 試験データの HEIC は偽物（owner sheet 付録 A.0） |
| 利用者の管理: editor に管理画面が出ない・viewer が保存できない・Disable・Reset Password・Delete | (c) | 試験手順 §6.3 |
| Additions の Domains をホスト名 1 行・GitHub でのサインイン無効 | (c) | 標準 §4.7、記録に結果の行なし |
| 施工実績の削除・非表示・複数写真（4 枚・5 枚目）・施工前／施工後 | (c) | 記録「残りの確認」 |
| 保存から公開までの所要時間 | (c) 未計測 | 記録「反映までの時間」「公開までの所要時間」 |
| 構築の失敗で前の公開が残る | (b)（`delivery-template/tests` の構築の止まり方）＋ Cloudflare の挙動は (c) | [`cms-incident-recovery.md`](cms-incident-recovery.md) §1 |
| Cloudflare の Rollback | (c) | 同 §2 |
| Sveltia で保存した後に Pages CMS でも開ける（両立） | (c) | — |
| Additions をやめて前のログインに戻す ZIP | (b) | 同 §4 |

## 2. SEO・問い合わせ・解析・CSP（統合の更新 ZIP に入っているもの）

> **2026-12-25**: 下の ZIP（sha256 `f85e9d3a…`）は**使わない**。日付の直し（「今日」が日本時間の朝 9 時前に前の日になる）を含む版に作り直す。手順は [`cms-finish-owner-sheet.md`](cms-finish-owner-sheet.md)。

統合の更新 ZIP は**準備済み・未適用**（「CMS の実機の試験が終わるまで当てない」）。20 ファイル（追加 6・変更 14・削除なし）、`content/`・`media/` を含まない。ZIP の sha256 `f85e9d3a…3caa5`。手元の確認: `npm ci`・構築・`npm test` 8/8・公開前の点検・13 頁の表示（PC・SP、CSP あり、問題 0）・管理画面の起動（CSP・SRI の警告 0）。

| 機能 | 印 | 根拠 |
|---|---|---|
| 施工実績ごとの頁 `/works/<ID>/`・title・description・canonical・構造化データ | (b) | PR #406、`seo.ts` |
| 既定は検索に出さない（`seo.indexing: "off"`: 全頁 noindex の meta と `X-Robots-Tag`、sitemap なし、robots.txt は `Allow: /`） | (b) | PR #406、`seo.ts` の `headersFile` |
| `seo.indexing: "on"`、sitemap、`lastmod`（git から） | (b)（架空の店では on にしない） | `lastmod.mjs` |
| 公開前の自動の点検（重複・リンク切れ・alt・構造化データと本文の一致・非公開の住所） | (b) 実環境の構築ではまだ | PR #413、`seo-check.ts` |
| 住所の表示・非表示の切り替え | (b) | PR #409 |
| 問い合わせのリンク（`tel:+81`・mailto・LINE の公式の友だち追加 URL）。空の欄は出さない、架空の店は出さない | (b) | PR #415、`inquiry.ts` |
| Cloudflare Web Analytics（同意 `consent: true` の後だけ、ワンクリックは使わない） | (b) | PR #410、`analytics.ts` |
| 店の頁の CSP を `_headers` で（`default-src 'none'`・`script-src 'none'`・`style-src 'self'`・`img-src 'self'`・`connect-src 'none'`・`frame-ancestors 'none'`、`unsafe-inline` なし）。管理画面は自分の CSP（meta）＋ヘッダは `frame-ancestors 'none'` だけ | (b) | PR #417、`csp.ts`・`seo.ts` |
| Cloudflare Pages が `_headers` を実際に付けること（ヘッダの実物） | (c) | `curl -I` での確認は §3.2 |
| 404.html（消した施工実績の URL） | (b) | ZIP の説明 |
| `*.pages.dev` から独自ドメインへの 301 | (c)（方法も未確認） | [`seo-standard.md`](seo-standard.md) §13 |
| 問い合わせフォーム（段階 2: Pages Functions + Turnstile + Email Service） | (c) 研究中、Email Sending は Beta | [`seo-keyword-and-inquiry-standard.md`](seo-keyword-and-inquiry-standard.md) §3.2 |

## 3. 実環境の試験を再開する準備

### 3.1 CMS の残りの試験（統合の ZIP を当てる**前**に）

前提: オーナーが実施（Claude は外部の操作をしない）。試験用の架空の店だけ。毎回、時刻・commit SHA・deployment ID・画面の文言をそのまま記録する。手順の正本は [`cms-additions-trial-steps.md`](cms-additions-trial-steps.md) §5・§6 と [`cms-live-trial-owner-sheet.md`](cms-live-trial-owner-sheet.md) 付録 A。

| ☐ | 試験 | 用意 | 合格の目安 | 測り方 |
|---|---|---|---|---|
| ☐ | 2 人目の admin・editor・viewer を作る | admin でサインイン → Administration → Users | 仮パスワードが 1 回だけ出る。パスワード管理アプリに入れる（チャット・画面写真に出さない） | 画面の文言 |
| ☐ | **editor** で iPhone の Safari と Brave から 1 枚・3 枚・**HEIC** で保存 | 本物の HEIC（「設定 → カメラ → フォーマット → 高効率」で撮った、店や人や車のナンバーの写らない写真） | 保存でき、commit の実行者が editor、公開の頁に出る。HEIC が WebP になる | `TOOL wait`（下）・`TOOL images --url URL --min-images N`・GitHub の `media/` の拡張子と大きさ |
| ☐ | 権限: editor に管理画面が出ない／viewer は保存できない／Disable で即使えない／Reset Password で全端末からサインアウト／Delete | 試験手順 §6.3 | どれも期待どおり | 画面の撮影と時刻 |
| ☐ | 施工実績の削除・非表示、複数写真（4 枚、5 枚目） | owner sheet 付録 A の 1・2 | 頁から消える・出ない、5 枚目は止まるか構築が止まって前の公開が残る | `TOOL images` |
| ☐ | 公開までの所要時間（3 回、中央値） | 保存の**直前**に `TOOL wait --url URL --marker "<新しい車種>" --interval 10 --timeout 900` | `"status": "found"` の `elapsed_ms` | 出力の JSON |
| ☐ | Pages CMS との両立 | Sveltia で保存した施工実績を app.pagescms.org で開き、文章だけ直して保存 | 保存でき（Please fix the errors が出ない）、Sveltia でも開ける | 画面の文言・commit |
| ☐ | 構築の失敗で前の公開が残る | GitHub の画面で `test-data/broken/no-photo.json` の中身を `content/works/` に作る、偽の HEIC の entry も | 構築が失敗し日本語の理由（`CONTENT_INVALID`・`CONTENT_PHOTO_HEIC`）、URL は前のまま | 失敗の deployment の記録・`TOOL images` が前と同じ |
| ☐ | 復旧と Rollback | 壊れた file を GitHub で消す → 成功。Deployments → 前の成功した deployment → Rollback → 最新に戻す | rollback の直後は前の頁、戻した後は最新 | deployment ID・`TOOL wait` |
| ☐ | GitHub の写真の独立の検証（Claude 側） | オーナーが repo の ZIP を渡す、または手元の clone | `TOOL originals --repo <clone>` で `with_gps` が空、WebP | 出力の JSON |
| ☐ | Additions の Domains をホスト名 1 行、GitHub でのサインインを無効 | 試験手順 §4 | 設定が残る | 画面 |

`TOOL` = Second Root の checkout で `npx tsx experiments/pages-cms/live-trial-measure.ts`（読むだけ。サインインも書き込みもしない）。`URL` = 試験の公開 URL。

### 3.2 統合の SEO・CSP の ZIP の検証（3.1 が終わった**後**、オーナーが当てる）

| ☐ | 手順 | 合格の目安 |
|---|---|---|
| ☐ | ZIP の sha256 が `f85e9d3a4eb819968558a32fb0057ae098d89f7d192d84bb2b025f013b13caa5`、`manifest.json` の各ファイルの sha256 と一致 | 一致 |
| ☐ | `.pages.yml`・`admin/config.yml`・`admin/index.html`・`site.config.json`・`site/*`・`build.mjs`・`lastmod.mjs` を**1 つの commit で**上げる（片方だけだと構築が止まり前の公開が残る） | 構築の記録の最後が `build ok` |
| ☐ | CMS で保存済みの施工実績と写真（例: 79c1a7d9 と WebP 3 枚）が残っている | 頁と GitHub に残る（ZIP は `content/`・`media/` を含まない） |
| ☐ | 頁の数と `/works/<ID>/`、404.html | 表示中の実績だけに頁、消した実績は 404 |
| ☐ | ヘッダ: `curl -sI URL`（トップ）、`curl -sI URL/works/<ID>/`、`curl -sI URL/admin/`、`curl -sI URL/media/<写真>`、`curl -sI URL/robots.txt` | 店の頁と写真に `content-security-policy: default-src 'none'; script-src 'none'; …; frame-ancestors 'none'` と `x-robots-tag: noindex, nofollow`。`/admin/` は CSP が `frame-ancestors 'none'` だけ（店の CSP が付かない）＋ noindex。CSP が 2 つ重なって付かないこと |
| ☐ | `curl -s URL/robots.txt` と `curl -sI URL/sitemap.xml` | `Allow: /`、sitemap の行なし、sitemap.xml は無い（404） |
| ☐ | ブラウザ（PC・iPhone）で全頁、開発者ツールの CSP の違反 | 0 件、デザインの崩れなし |
| ☐ | 管理画面: ログイン → 写真つきで 1 件保存（3.1 と同じ） | CSP で止まらない（`wasm-unsafe-eval`・Worker の `https://`/`wss://`・`form-action https://github.com` が残っている） |
| ☐ | CMS の「営業時間・臨時休業」に住所の表示・メール・LINE の ID の欄 | 欄が出る。架空の店なので入れてもボタンは出ない |
| ☐ | 戻し方 | Cloudflare で ZIP の前の deployment に Rollback（repo は次の保存で戻るので、戻すなら repo も前の版に） |

注: `curl -I` は Claude の手元からも読むだけで行える（公開 URL への GET/HEAD）。ZIP を当てる操作はオーナー。

## 4. Google とドメイン（お客様の名義）

### 4.1 Google ビジネスプロフィール（GBP）

既存の規則: [`seo-standard.md`](seo-standard.md) §8、お客様向け [`seo-customer-manual.md`](seo-customer-manual.md) §5。状態は全部 (c)（方針だけ）。

2026-11-30 に公式で確かめて足す点（[G1]〜[G4]）:

| 項目 | 内容 | 出典 |
|---|---|---|
| 費用 | 「You can add or claim your business at no charge.」 | [G1] |
| 作り方 | business.google.com/add で追加、または Google マップの未確認のプロフィールを「Claim this business」。すでに確認済みなら持ち主の権限を申請する | [G1] |
| 確認 | Google アカウントが要る。方法は Google が自動で決め変えられない（電話・SMS・メール・ビデオ通話・郵便・動画）。郵便のコードは多くが 14 日以内、30 日で失効。審査は「up to 5 business days」。サイトを Search Console で確認済みなら即時のことがある | [G2] |
| オーナーと管理者 | 「multiple owners but only one primary owner」。管理者はユーザーの追加・削除とプロフィールの削除ができない。追加: ビジネス プロフィールの設定 → ユーザーと権限 → 追加 → メール → オーナーか管理者 → 招待。新しいオーナー・管理者は 7 日たつまで削除・ユーザーの削除・メインのオーナーの移動ができない | [G3] |
| メインのオーナーの移動 | メインのオーナーだけができ、相手はオーナーか管理者であること。メインのオーナーは移す前に自分を外せない | [G4] |

**標準（足すもの）**:
1. お客様が**メインのオーナー**。店の中のもう 1 人を**オーナー**に（失ったときの備え。LINE・Additions と同じ考え方）。
2. Second Root は付けるなら**管理者**（オーナーにしない）。7 日の待ちがあるので、引き渡しの日付から逆算して招待してもらう。引き渡しでお客様が「ユーザーと権限」から外す。
3. 確認の方法・期間は約束しない（[`seo-standard.md`](seo-standard.md) §12.1）。サイトの Search Console の確認を先に済ませると GBP の確認が速くなることがある（[G2]、保証ではない）。
4. 店名・住所・電話はサイト・LINE と同じ表記（§8.2、[`line-official-account-standard.md`](line-official-account-standard.md) §4）。

### 4.2 Search Console

既存の規則: [`seo-standard.md`](seo-standard.md) §7（プロパティの種類・確認の方法・役割・引き渡しで所有を残さない手順）、お客様向け [`seo-customer-manual.md`](seo-customer-manual.md) §4。状態は (c)。

2026-11-30 に公式で確かめて足す点:

- 役割: 確認済みの所有者・委任された所有者・フル ユーザー・制限付きユーザー・関係者（associate）。所有者でない人は 100 人まで。追加は 設定 → ユーザーと権限 → ユーザーを追加（Google アカウントが要る、メールのグループは不可）[S1]。
- **所有者を消してもトークンは消えない**。「使われていない所有権の確認トークン」から消さないと、消した人が確認し直せる [S1]（[`seo-standard.md`](seo-standard.md) §7.4 の 2 を補う）。
- ドメイン プロパティの確認は DNS（TXT、ホストは空か `@`。CNAME の方法もある）だけ。反映に「up to two or three days」かかることがある。確認の後も DNS のレコード（TXT か CNAME）を消さない。root で確認すれば全サブドメインも [S2]。
- 料金: 今回読んだ頁に料金の記載は無い（**未確認**。repo の文書は「無料の道具」として扱っている）。
- 独自ドメインを使うなら: お客様の Cloudflare の DNS に TXT を入れる（お客様の操作、または Second Root がメンバーとして一緒に画面で）。`*.pages.dev` のままなら URL プレフィックス＋HTML タグ（§7.2 のまま）。

### 4.3 独自ドメイン

状態: 全部 (c)。試験は `*.pages.dev` だけ。

| 項目 | 内容 | 出典 |
|---|---|---|
| 誰が買うか | **お客様の名義**（Second Root の名義で取らない。[`cms-delivery-standard.md`](cms-delivery-standard.md) §0 の原則） | 社内 |
| Cloudflare Registrar の価格の考え方 | 「does not mark up domain prices at all」「at or below what registries and ICANN charge us」、WHOIS の秘匿は無料 | [D1] |
| Cloudflare Registrar の `.jp` | **扱っていない**（公式の TLD の一覧に jp・co.jp が無い。日本語ドメイン（IDN）も不可） | [D2]・[D3] |
| `.com` の金額 | Cloudflare の公式の頁に金額の記載が見つからない（**未確認**）。第三者のサイト（公式ではない）は US$10.46 と表示 | [D1]・（参考 cfdomainpricing.com、NameBeta 運営） |
| `.jp` の登録の資格 | 「日本国内に住所を持つ組織・個人・団体」。汎用 `.jp` は数の制限なし | [D4] |
| `.co.jp` | 「日本国内で登記を行っている会社」。原則 1 組織 1 つ。**個人事業は対象外**（任意団体は GR.JP など） | [D4]・[D5] |
| `.jp` の金額の例 | 例: ある登録事業者の頁で「（ローマ字）.jp 1円(960円)」「.com 1円(750円)」（初年度の宣伝の価格、税込、括弧は 2 つ目から。更新の価格は保有数で変わるとあり**未確認**、別に「サービス維持調整費」がかかる）。**例であり標準の価格ではない**。`.co.jp` の金額は**未確認** | [D6] |
| DNS | Pages で apex（`example.jp`）を使うには、**そのドメインを Pages と同じ Cloudflare アカウントのゾーンにし、ネームサーバーを Cloudflare に**する。サブドメイン（`www.example.jp`）だけなら、他社の DNS で CNAME を `<project>.pages.dev` に向けてもよい（先に Pages の「Set up a domain」を通す。手で CNAME だけ足すと 522）。CAA があると証明書が出ないことがある | [D7] |
| Pages の独自ドメインの数 | Free で 1 プロジェクト 100 | [C1] |
| `*.pages.dev` からの 301 | 方法は**未確認**（[`seo-standard.md`](seo-standard.md) §13） | — |

**標準の案（決めるのはオーナーとお客様）**:
- `.jp` を使うなら、`.jp` を扱う登録事業者でお客様が買い、ネームサーバーをお客様の Cloudflare に向ける（apex を Pages で使うため）。`.com` などは Cloudflare Registrar でお客様が買うと DNS まで 1 つのアカウントで済む。
- 費用（登録・更新）はお客様が直接払う。更新の切れは**サイトが見えなくなる**ので、自動更新とカードの期限をお客様が管理する。Second Root は更新の代行をしない（既定）。
- 移る順: ドメインを足す → 証明書が出る → Search Console のドメイン プロパティ（TXT）→ `seo.siteUrl` を正規のホストに → `seo.indexing: "on"`（内容の承認の後）→ `*.pages.dev` の扱い（301 の方法を確かめてから）。

## 5. 費用・無料枠・商用利用の要約

既存の表: [`cms-running-costs.md`](cms-running-costs.md)（repo の文書が引用した上限の要約）。ここでは 2026-11-30 に公式の頁で読み直した・足した点だけを書く。

| 部品 | 費用 | 無料の範囲・条件（2026-11-30 に公式で読んだもの） | 商用利用 | 出典 |
|---|---|---|---|---|
| Cloudflare Pages（Free） | 0 円 | 構築 月 500 回・同時 1・20 分、1 サイト 20,000 ファイル、1 ファイル 25 MiB、1 アカウント 100 プロジェクト、独自ドメイン 1 プロジェクト 100、ダッシュボードの利用者は無制限。deployment は 30 日（最新 100 件と今の本番は残る） | Free の頁に可否の記載なし（**未確認**。規約の本文は今回読んでいない） | [C1]・[C2] |
| `_headers` | 0 円 | 規則 100 まで、1 行 2,000 文字。**静的なファイルの応答だけ**（Pages Functions の応答には付かない）。複数の規則が当たると全部付き、同じヘッダはカンマでつながる。`! 名前` で外せる | — | [C3] |
| Cloudflare Workers・Durable Objects（Additions） | 0 円 | Workers Free 100k 要求／日・10 ms CPU（以下は [`cms-running-costs.md`](cms-running-costs.md) §1 のまま） | 同上 **未確認** | [C2] |
| GitHub Free | 0 円 | 非公開 repo 無制限、Actions 2,000 分／月（公開 repo は無料）、Packages 500 MB、非公開 repo の協力者 無制限。Team は 1 人 月 $4 | 料金の頁に記載なし（**未確認**。規約は今回読んでいない） | [H1] |
| Sveltia CMS・Additions | 0 円 | （[`cms-running-costs.md`](cms-running-costs.md) §1） | MIT | — |
| hosted の Pages CMS（今は第一候補ではない） | 0 円 | 規約に商用・数の上限の記載なし | **未判定**（問い合わせ未送信） | [`pages-cms-hosted-terms.md`](pages-cms-hosted-terms.md) |
| Google ビジネスプロフィール | **無料**（「at no charge」） | 対象は営業時間中に対面する店（[`seo-standard.md`](seo-standard.md) §8.1） | — | [G1] |
| Google Search Console | 頁に料金の記載なし（**未確認**） | — | — | [S1]・[S2] |
| LINE 公式アカウント | 0 円のプランあり（月 200 通、チャットは数に入らない）。有料は月 5,000 円・15,000 円（税別） | [`line-official-account-standard.md`](line-official-account-standard.md) §3 | 個人・法人とも可、運用の委託も可 | LINE の文書の §10 |
| 独自ドメイン | かかる。`.jp` は例で初年度の宣伝価格のみ、更新は**未確認**。`.com` は Cloudflare の at-cost（金額は公式で**未確認**） | §4.3 | — | [D1]〜[D6] |

- [`cms-running-costs.md`](cms-running-costs.md) の「Google ビジネスプロフィール 未調査」「独自ドメイン 未調査」は、上の行で一部埋まった（ドメインの金額は例だけ）。同じ文書を直すのは別の小さな PR でよい。
- 「ずっと無料」「費用は一切かからない」とは言わない（[`cms-running-costs.md`](cms-running-costs.md) §5）。

## 6. 出典（参照 2026-11-30）

| 記号 | URL |
|---|---|
| C1 | https://developers.cloudflare.com/pages/platform/limits/ |
| C2 | https://www.cloudflare.com/plans/ |
| C3 | https://developers.cloudflare.com/pages/configuration/headers/ |
| D1 | https://www.cloudflare.com/products/registrar/ |
| D2 | https://developers.cloudflare.com/registrar/top-level-domains/ |
| D3 | https://www.cloudflare.com/tld-policies/ |
| D4 | https://jprs.jp/about/jp-dom/spec/ |
| D5 | https://jprs.jp/about/dom-rule/restriction-relaxation/ |
| D6 | https://www.onamae.com/ （登録事業者の 1 例。価格は宣伝・変動あり） |
| D7 | https://developers.cloudflare.com/pages/configuration/custom-domains/ |
| G1 | https://support.google.com/business/answer/2911778 |
| G2 | https://support.google.com/business/answer/7107242 |
| G3 | https://support.google.com/business/answer/3403100 （answer/3415998 は 404 だった） |
| G4 | https://support.google.com/business/answer/3415281 |
| S1 | https://support.google.com/webmasters/answer/7687615 |
| S2 | https://support.google.com/webmasters/answer/9008080 |
| H1 | https://github.com/pricing |

読んでいないもの（未確認のまま）: Cloudflare の Self-Serve Subscription Agreement の商用の条文、GitHub の利用規約の本文、Cloudflare の公式の `.com` の金額。

## 7. 納品・お客様の満足・納品後の負担への効き方

- **納品**: (a)/(b)/(c) を分けたので、打ち合わせ・契約で「できる」と言える範囲が 1 枚で分かる。残りの試験は §3.1 の 10 行、ZIP の検証は §3.2 の 10 行に絞った。
- **お客様の満足**: 写真つきの更新がスマートフォンから通ることは (a)。ただし editor の権限・Safari・HEIC が (c) なので、店の人が日常に使う形での確認が次の山。
- **納品後の負担**: 全部をお客様の名義に置き、Second Root は引き渡しで抜ける（[`cms-delivery-standard.md`](cms-delivery-standard.md) §8）。残る手間は Additions の更新（Dependabot）と GBP・Search Console・LINE をお客様が自分で見ること。誰が持つかは契約で決める。
