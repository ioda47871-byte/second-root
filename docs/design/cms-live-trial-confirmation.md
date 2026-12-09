# CMS の実環境の試験: 最終確認の依頼（オーナーの署名用、Issue #380）

> **置き換え済み（2026-11-29）**: これは hosted の Pages CMS の時期（2026-11-27）の確認の依頼で、記録のために残す。試験は実際には Organization `sr-cms-trial` で行い（§1 の「個人のアカウント・組織は作らない」とは違う）、顧客向けのログインは Sveltia CMS Additions に変えた。今の試験の手順は [`cms-additions-trial-steps.md`](cms-additions-trial-steps.md)、納品の標準は [`cms-delivery-standard.md`](cms-delivery-standard.md)、結果は [`cms-live-trial-results.md`](cms-live-trial-results.md)。

2026-11-27。状態: **確認の依頼だけ**。Claude はサインイン・アカウントの作成・GitHub App の導入・公開・送信をしていない。
試験の目標日: **2026-11-28**（2026-11-27 オーナー）。無料枠だけ・課金なし・独自ドメインと DNS の変更なし・本番と実顧客の環境から隔離。
オーナーは 2026-11-27 に実環境の試験（Pages CMS + GitHub + Cloudflare Pages、**架空の自動車施工店のデータだけ**）を承認した。
実際の導入・作成・公開は、**この頁の対象と権限を見たうえでのオーナーの最終確認の後**に行う。問い合わせの送信は承認されていない。
手順の詳細は [`cms-live-trial-owner-sheet.md`](cms-live-trial-owner-sheet.md)、構築の設定の正本は納品用 repo の雛形の `README.md`（`experiments/pages-cms/delivery-template/README.md`、PR #385 で develop にマージ済み。試験用 repo は `~/second-root-trial/sr-cms-trial-autocare`（ローカルだけ、remote なし。PR #387 の付録 A.0））。

## 1. 対象

| 項目 | 案（オーナーが決めて ☐ に印） |
|---|---|
| 試験用 repo の名前 | `sr-cms-trial-autocare`（実店名・業種の固有の言葉を入れない） ☐ |
| 公開 / 非公開 | **非公開（private）** ☐。理由: 試験の中身を外に出さないため。雛形の構築は公開する頁から写真のメタデータ（位置情報を含む）を除くが、**repo には上げた元のファイルがそのまま残る**（`pages-cms-phone-photos.md` §4）。試験の画像は合成で、スマートフォン相当の試験用 JPEG には架空の位置情報（北緯 0°・東経 0°）だけを入れてある（公開する頁から消え、repo の元のファイルには残ることを確かめるため）。実在の場所の位置情報は入れない。本番でも非公開にする前提を試す |
| repo の持ち主 | オーナーの個人の GitHub アカウント ☐（組織は作らない）。アカウント名: ________ |
| 本番の枝 | `main` ☐ |
| 顧客役 | オーナーの 2 つ目のメールアドレス（GitHub アカウントなし）を Pages CMS の協力者として招く ☐ |
| 非認可の確認 | 招いていないメールアドレス、または repo に権限の無い GitHub アカウント ☐ |
| Claude の push | 既定はオーナーが push。Claude に push させるなら、repo 名と使う認証情報をここに書く: ________ ☐ |

## 2. 今の接続の状態

**ローカルで分かること**: この開発の repo（Second Root）の remote は `github.com/ioda47871-byte/second-root`。記録（`docs/STAGING.md`）には Vercel の team `brot-yanagi` と GitHub の連携がある。
**API で確かめたこと（2026-11-27、読むだけ）**: 開発で使っている GitHub アカウントは `ioda47871-byte`（個人、type User）。所属の組織は見えない。`ioda47871-byte/sr-cms-trial-autocare` はまだ無い（404）。入っている GitHub App の一覧は、Claude の token では読めない（403 「Resource not accessible by personal access token」）。
**分からないこと**: Cloudflare のアカウントの有無、Cloudflare と GitHub がすでにつながっているか、どの GitHub App がどのアカウントに入っているか。Claude からは見えない。

**オーナーが見る画面**（サインインはオーナーだけ）:
1. GitHub → 右上のアイコン → **Settings** → Integrations の **Applications** → **Installed GitHub Apps**: 「Cloudflare Workers and Pages」「Pages CMS」が入っているか、入っていれば Configure で範囲（All / Only select）を見る（https://docs.github.com/en/apps/using-github-apps/reviewing-and-modifying-installed-github-apps）。
2. 同じ画面の **Authorized GitHub Apps** タブ: 両方の App を認可済みか。
3. 組織に属しているなら: Your organizations → Settings → Third-party Access の **GitHub Apps**。
4. https://dash.cloudflare.com → **Workers & Pages**: 既存のプロジェクトと、つながっている Git の repo。Cloudflare は「A GitHub account should only point to one Cloudflare account」とする（https://developers.cloudflare.com/pages/configuration/git-integration/github-integration/）。本番・顧客用の Cloudflare につながっている GitHub アカウントなら、試験は別の GitHub アカウントで行う。

結果: Cloudflare のアカウント ☐ 有り ☐ 無し（作る）／ Cloudflare と GitHub の接続 ☐ 無し ☐ 有り（相手: ______）

## 3. 入れる GitHub App

| App | 範囲 | 公式に書かれた権限 | 確かめ方 |
|---|---|---|---|
| Pages CMS（hosted、github.com/apps/pages-cms、開発者 pages-cms） | **Only select repositories** = 試験用 repo だけ | **GitHub の公開の API で確認（2026-11-27、`GET /apps/pages-cms`）**: Contents **読み書き**・Actions **読み書き**・`repository_creation` **書き込み**、Checks・Deployments・Pages・Commit statuses・Metadata・Email addresses を読み。受け取るイベント: delete・push・repository・workflow_run。**Administration は要求していない**。`repository_creation` は App が入っているアカウント（組織）に repo を作れる権限で、作った repo には自動で接近できる（下の段落の GitHub の文書） | 導入の画面の権限が上と同じかを見て**撮影して残す**。違えば止める。`repository_creation` 書き込みと Actions 書き込みを認めて続けるかをオーナーが判断 ☐ |
| Cloudflare Workers and Pages（開発者 cloudflare） | **Only select repositories** = 試験用 repo だけ（Cloudflare も推奨） | **GitHub の公開の API で確認（2026-11-27、`GET /apps/cloudflare-workers-and-pages`）**: **Administration 読み書き**・Contents 読み書き・Checks 読み書き・Deployments 読み書き・Pull requests 読み書き、Metadata 読み。受け取るイベント: pull_request・push。**管理者の権限（Administration）を要求する**ので、範囲を試験用 repo だけに限ることが前提 | 導入の画面の権限が上と同じかを見て**撮影して残す**。Administration 読み書きを試験用 repo に限って認めるかをオーナーが判断 ☐ |

GitHub App の repo の権限は「Only select repositories」で選んだ repo に効く。ただし `repository_creation` について GitHub は「Your app is automatically given access to repositories it creates」「If the app creates any repositories, the app will automatically be granted access to those repositories as well」と書く（https://docs.github.com/en/apps/creating-github-apps/registering-a-github-app/choosing-permissions-for-a-github-app 、https://docs.github.com/en/apps/using-github-apps/installing-a-github-app-from-a-third-party ）。つまり**試験用 repo だけを選んでも、Pages CMS がアカウントに新しい repo を作ることは止められない**（作った repo には自動で接近できる）。導入の画面と上の一覧が違ったら、導入せずに止める。

## 4. Cloudflare Pages の設定（納品用 repo の README と同じ）

Framework preset: None ／ Build command: `npm ci && npm run build` ／ Build output directory: `dist` ／ Root directory: 空 ／
環境変数: `SKIP_DEPENDENCY_INSTALL` = `1` ／ Node: `.node-version`（22.23.4）／ 秘密: なし ／ Preview branch: None（プレビューを作らない）。
README と違ったら README が正しい。実際の Pages ではまだ試していない。

## 5. 費用

- **Cloudflare Pages Free**: 構築は月 500 回、同時 1 つ、1 回 20 分、1 サイト 20,000 ファイル、1 ファイル 25 MiB（https://developers.cloudflare.com/pages/platform/limits/）。試験では支払いの方法を登録しない。
- **Pages CMS（hosted）**: 公式は「100% free」と案内（https://pagescms.org/）。**料金がかからないという案内であって、商用の利用の約束ではない**（規約は app.pagescms.org・商用・上限に触れていない。[`pages-cms-hosted-terms.md`](pages-cms-hosted-terms.md)）。
- GitHub: 個人のアカウントの非公開 repo 1 つ。GitHub の料金はこの文書では調べていない。

## 6. 公開されるもの

- **架空の自動車施工店のサイト**が `https://<プロジェクト名>.pages.dev` に**誰でも見られる形で**公開される（プロジェクト名がホスト名になる。https://developers.cloudflare.com/pages/get-started/git-integration/）。店名は「架空のカーケア工房 そらいろ」で、頁の上に「提案用デモ（架空の店）」と出る（`experiments/pages-cms/auto-site.ts`）。実店名・ロゴ・写真・連絡先は無い。
- 検索エンジンに載る可能性がある。試験が終わったら §7 で消す。独自ドメイン・DNS は使わない。
- Pages CMS の管理画面は公開されない（サインインした人と招いた協力者だけ）。

## 7. 後片付け（試験の後、オーナー）

1. Cloudflare: プロジェクト → Settings → **Delete project**（https://developers.cloudflare.com/pages/get-started/git-integration/）。
2. GitHub: Installed GitHub Apps → 「Cloudflare Workers and Pages」と「Pages CMS」→ Configure → **Uninstall**。接続を外すと新しい構築は止まり、前の deployment は残る（Cloudflare の GitHub の文書）ので、1 を先に行う。
3. Authorized GitHub Apps で両方を **Revoke**。
4. 試験用 repo を削除。
5. Pages CMS の hosted に残る協力者・キャッシュの消し方は公式に無い。残ることを記録する。

## 8. 署名

上の対象・権限・公開・費用・後片付けを確認し、試験の導入・作成・公開を認める。問い合わせの送信は含まない。

日付: ________ ／ オーナー: ________ ／ 例外・条件: ________

出典のアクセス日: 2026-11-27（https://pagescms.org/docs/guides/installing/github-app/ は 2026-11-26 に読み、2026-11-27 の owner sheet で再掲）。
