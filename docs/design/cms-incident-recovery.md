# 店舗サイトの障害と戻し方（Sveltia CMS + Additions + GitHub + Cloudflare Pages）

- 位置づけ: Issue #380（DEV-380）。**社内の手順書**（お客様向けの版は、契約の後にこれから作る）。お客様の名前は書かない。
- 印: **【試験済】** = 架空の店の試験（[`cms-live-trial-results.md`](cms-live-trial-results.md)、以下「記録」）で起きた・確かめた。**【文書】** = 各社の公式の文書に基づく理解（試験していない）。**【ローカル】** = ローカルの試験だけ。**【未検証】** = 文書・ソースからの手順で、まだ試していない。
- 秘密（`ADMIN_SECRET`・パスワード）はチャット・ファイル・スクリーンショットに書かない（[`cms-additions-trial-steps.md`](cms-additions-trial-steps.md) の「秘密の扱い」）。
- 最初に見るもの: ① GitHub のサイトの repo の Commits（何が保存されたか）② Cloudflare の Workers & Pages → サイト → Deployments（構築の成功・失敗と記録）③ 公開のサイト。

## 1. 構築が失敗した（保存したのにサイトが変わらない）

- **前に公開していたサイトは残る（設計上の見込み）**。失敗した構築は本番に出ず前の deployment が本番のまま、というのは **Cloudflare の文書に基づく理解で、試験では確かめていない**（repo の文書に引用があるのは rollback の対象が「成功した本番の deployment だけ」という点まで。[`cms-live-trial-owner-sheet.md`](cms-live-trial-owner-sheet.md) §1.3）。納品用の構築も「a stopped build leaves dist/ as it was」（`delivery-template/README.md`）。
  - 状態: Cloudflare の挙動は【文書】。構築の止まり方と「前の出力が残る」は【ローカル】（`delivery-template/tests`）。実環境でわざと壊して確かめる試験は【未検証】（[`cms-live-trial-owner-sheet.md`](cms-live-trial-owner-sheet.md) 付録 A の 11、記録の「残りの確認」）。
- 手順:
  1. Cloudflare の Deployments で失敗した構築を開き、記録の最後を読む。`build.mjs` が**日本語の理由**を出す（写真の形式・大きさ、`SEO_CHECK_FAILED` の一覧、非公開の住所、リンク切れなど。`photos.ts`・`seo-check.ts`）。
  2. 理由が指す content（`content/works/*.json` など）を CMS で直す。CMS で直せなければ GitHub の画面でその JSON を直すか消す。
  3. 次の保存で構築が走り、成功すれば反映される。
- 注意: 編集者（Additions のアカウント）は Cloudflare の画面を見られない。編集者には「保存して数分たってもサイトが変わらなければ管理者に伝える」と案内する（[`cms-meeting-brief-2026-11-30.md`](cms-meeting-brief-2026-11-30.md) §5 の 3）。

## 2. 間違った内容を保存した

| 方法 | 手順 | 状態 |
|---|---|---|
| CMS で直す（第一） | 施工実績を直す・非表示にする・消す。保存で構築が走る | 編集の保存は【試験済】（記録: CMS から説明を編集）。非表示・削除は【未検証】 |
| GitHub の履歴から戻す | repo でそのファイルの History を開き、正しかった版の中身を見て、Edit で同じ中身にして `main` に commit する（Pages CMS が止まったときの代わりの道としても使う、[`pages-cms-hosted-terms.md`](pages-cms-hosted-terms.md) §4）。GitHub の画面で個別の commit をそのまま打ち消すボタンがあるかは**未確認** | 【未検証】 |
| Cloudflare で前の公開に戻す（すぐ） | Deployments → All deployments → 対象の「⋯」→ **Rollback to this deployment**。対象は成功した本番の deployment だけ（プレビュー不可）。30 日より古いものは、最新の 100 件と今の本番を除いて消える（[`cms-live-trial-owner-sheet.md`](cms-live-trial-owner-sheet.md) §1.3「rollback」）。**repo は変わらないので、次の保存で最新の内容に戻る**（[`cms-additions-trial-steps.md`](cms-additions-trial-steps.md) §9）。落ち着いたら repo も直す | 【未検証】 |

- 写真をアップロードし直した場合、前の写真は repo に残る（どこからも参照されなければ公開されない。記録: 公開前の確認）。消すかは別に決める。

## 3. CMS に入れない（ログイン）

| 状況 | 戻し方 | 出典・状態 |
|---|---|---|
| 編集者がパスワードを忘れた | 管理者が Administration → Users → **Reset Password**。新しい仮パスワードが出て、本人は全端末でサインアウト。メールは送られないので、管理者が本人に渡す | [`cms-auth-choice.md`](cms-auth-choice.md) §2.1・§2.3。【未検証】（[`cms-additions-trial-steps.md`](cms-additions-trial-steps.md) §6.3 の 5） |
| 管理者がパスワードを忘れた | もう 1 人の管理者が Reset Password。いなければ `/admin/` → **Use Admin Secret** でウィザードを開き、管理者のパスワードを戻すか新しい管理者を作る | 同 §2.3。【未検証】 |
| 管理者のパスワードも `ADMIN_SECRET` も無い | Cloudflare で Worker の `ADMIN_SECRET` を新しい値にする → ウィザードで **Start Over**。全員サインアウト、GitHub App の private key の入れ直しが要る（手順の細部は未検証） | 同 §2.3、[`cms-additions-trial-steps.md`](cms-additions-trial-steps.md) §9。【未検証】 |
| `ADMIN_SECRET` が漏れた疑い | Cloudflare で新しい値に変え、ウィザードで前の値を聞かれたら入れる（全員そのまま）。前の値が分からなければ Start Over | [`cms-additions-trial-steps.md`](cms-additions-trial-steps.md) §9。【未検証】 |
| 何度も失敗して入れない | 回数の制限（IP ごと 10 分 30 回、ID ごと失敗 10 回／10 分）で HTTP 429。**待てば戻る**（恒久のロックなし）。`ADMIN_SECRET` の誤りはウィザードを最大 10 分止める | 評価書 [`cms-sveltia-additions-evaluation.md`](cms-sveltia-additions-evaluation.md) §1.2。【未検証】 |
| 毎回入り直しになる | セッションは 1 日使わないか 7 日で切れる（仕様） | 同 §1.2 |
| ログイン画面が出ない・Load failed | §6 と §7 | — |

## 4. Additions の Worker の不具合

| 状況 | 戻し方 | 状態 |
|---|---|---|
| 古い版で動いている（例: 設定で 403） | 写しの repo の `package.json` で `@sveltia/cms-additions` を最新版にして `main` に commit → Workers Builds の Deploy の成功を待つ。Dependabot の PR があればそれをマージ。`wrangler.jsonc` は触らない | 【試験済】（記録: Additions のセットアップ。1.0.0 → 1.0.2） |
| 新しい Deploy が出ない | Worker → Settings → Builds で接続先の repo と本番の枝 `main` を確かめる | [`cms-additions-rate-limit.md`](cms-additions-rate-limit.md) §6 の 4。【未検証】 |
| 更新の後におかしい | 同じ major の中なら前の版に戻しても動く（「Within a major version, an update only adds to the database」） | 評価書 §5.1。【未検証】 |
| Worker が止まっている | サインイン済みの人は token が切れるまで（最長 1 時間）使える。公開のサイトは影響なし | 評価書 §1.1。【未検証】 |
| Additions をやめて前のログインに戻す | 戻しの ZIP を当てる（token/GitHub のログイン、#398 の CSP は残る）。急ぐなら Cloudflare Pages で前の deploy に Rollback | [`cms-additions-trial-steps.md`](cms-additions-trial-steps.md) §9。【ローカル】（ZIP を当てた構築・試験は通った） |

## 5. GitHub App の権限・範囲が変わった

- Additions の App（ウィザードが作ったもの）と「Cloudflare Workers and Pages」は、どちらも **Only select repositories でサイトの repo だけ**に入れておく。範囲を変えたら Settings → Applications（Organization なら Third-party Access → GitHub Apps）で確かめる（[`cms-live-trial-confirmation.md`](cms-live-trial-confirmation.md) §2）。
- サイトの repo が App の範囲から外れると、CMS の保存（Additions）か構築（Cloudflare）が止まる。範囲に戻す。【未検証】
- repo の持ち主が変わった: 「Install the app for the new owner, with the repository selected, then run the setup wizard again」（評価書 §5.4）。【未検証】
- すぐ全部止めたい: GitHub で App を **Suspend** か Uninstall。配った token は最長 1 時間で切れる（評価書 §4.3）。【未検証】
- private key の漏えいの疑い: App の設定で新しい key を作ってから古い key を消す。Additions には key を差し替える操作がある（手順の文書は未確認、評価書 §4.3）。【未検証】
- Cloudflare の GitHub の接続を外すと新しい構築は止まり、前の deployment は残る（[`cms-live-trial-confirmation.md`](cms-live-trial-confirmation.md) §7）。

## 6. 設定のときの 403（rate limit）

- 「GitHub responded with 403: API rate limit exceeded」→ Additions を最新版に上げる。詳しくは [`cms-additions-rate-limit.md`](cms-additions-rate-limit.md) §6。【試験済】
- 日常の運用では同じ 403 は起きない見込み（同 §7）。

## 7. 大きな写真・「Load failed」

- 原因と調べ方は [`cms-sveltia-load-failed.md`](cms-sveltia-load-failed.md)。管理画面の CSP に `'wasm-unsafe-eval'` が無いと、iPhone で WebP にできず巨大な PNG のまま送ろうとして失敗しうる（PR #398 で直した）。
- 失敗の後は、GitHub の Commits で**途中まで保存されていないか**を見る（写真だけ入って施工実績の JSON が無い、がありうる）。試験の 1 回では部分的な保存は無かった【試験済】（記録: 部分的な保存の有無）。
- hosted の Pages CMS の 413 は [`cms-upload-limit-options.md`](cms-upload-limit-options.md)（約 3.3 MB を超える写真は不可）。【試験済】

## 8. Cloudflare・GitHub の障害

- **Cloudflare の障害**: サイトは Cloudflare から配信されるので、障害の間は見えなくなりうる。content の原本は GitHub に残る。できることは待つことだけ（Free の保証は無い、[`cms-auth-choice.md`](cms-auth-choice.md) §7）。【未検証】
- **Additions の Worker だけの障害**: §4。公開のサイトは静的なので影響しない。
- **GitHub の障害**: CMS で読めない・保存できない。公開のサイトは残る。待つ。【未検証】
- 障害の後、保存が途中で止まっていないかを §7 と同じく Commits で見る。

## 9. 管理の権限を失った

| 失ったもの | 戻し方 | 出典・状態 |
|---|---|---|
| Additions の管理者 | §3（もう 1 人の管理者 → `ADMIN_SECRET` → Start Over） | 【未検証】 |
| GitHub の持ち主のアカウント（2FA の手段を全て失った） | GitHub Support でも戻せず「permanently lost」になりうる。だから持ち主の 2FA の復旧用コードの保管を納品の手順に入れる。Organization の持ち主を 2 人にしておくことは Second Root の推奨（GitHub の文書での確認はしていない） | [`cms-auth-choice.md`](cms-auth-choice.md) §3.4・§8 の 3 |
| Cloudflare のアカウント | **未調査**（repo に Cloudflare のアカウントの復旧の文書が無い） | — |
| Search Console | 確認済みの所有者が 1 人以上いれば、その人が足せる。全員いなくなるとプロパティに誰も入れない | [`seo-standard.md`](seo-standard.md) §7.1 |

## 10. Second Root の道具（Claude Code）のサインインが切れた

- お客様のサイトとは関係ない。Second Root の作業用の環境（WSL の `sr-designgen`）の話。
- 手順は [`docs/operations/design-wsl-autonomy.md`](../operations/design-wsl-autonomy.md) §1 の「サインインが切れたときの復旧」（`admin.sh run sr-designgen -- /bin/bash -lc 'claude auth login'`、オーナーが実行）。2026-11-29 にオーナーが実施して成功。
- Claude は自分でサインインしない・資格情報を扱わない。

## 11. 連絡のときに伝えること

時刻、端末とブラウザ、誰のアカウントか（ID だけ。パスワードは書かない）、画面の文言そのまま、GitHub の最新の commit、Cloudflare の失敗した deployment の記録の最後の数行。
