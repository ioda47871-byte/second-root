# 打ち合わせの準備メモ（2026-11-30 14:00、自動車施工店のサイト）— オーナー用・社内

- 位置づけ: Issue #380（DEV-380）。**社内の資料で、お客様に渡さない**。お客様の名前・店名・地域・写真はこの repo に書かない。
- 状態（2026-11-29、origin/develop `dd20fb72` 時点）: CMS の範囲・費用・契約は**まだ合意していない**。この資料のどの行も、お客様への約束ではない。
- 根拠: 試験の記録 [`cms-live-trial-results.md`](cms-live-trial-results.md)（以下「記録」）と、各調べの文書。記録の行を「記録: 行名」で示す。
- 関連: 納品の標準手順 [`cms-delivery-standard.md`](cms-delivery-standard.md)、費用 [`cms-running-costs.md`](cms-running-costs.md)、障害の戻し方 [`cms-incident-recovery.md`](cms-incident-recovery.md)。

## 1. 何をどこまで言えるか（A/B/C/D）

凡例: **A** = 実環境の試験（架空の店「そらいろ」、`sr-cms-trial-autocare.pages.dev`）で確かめた。明日、説明・実演してよい。
**B** = 作って、ローカルの試験だけ通った。「仕組みは作ってあり、本番の環境ではまだ」と言う。
**C** = まだ確かめていない／契約の後に行う。「これから確かめます」としか言わない。
**D** = 提供しない・範囲の外。

### A. 実環境で確かめた（説明・実演してよい）

| 項目 | 確かめたこと | 根拠 |
|---|---|---|
| iPhone から写真つきで施工実績を新規登録 | iPhone（Brave）から ID・パスワードで入り、写真 3 枚つきの施工実績を保存 → GitHub に自動保存 → Cloudflare が自動で公開。手作業のデプロイなし | 記録:「iPhone（Brave）から ID・パスワードでログインし、写真 3 枚つき…」（commit 5709a4a、deploy 8bd63e33）。**管理者（admin）のアカウントで**の成功 |
| ID・パスワードのログイン（Sveltia CMS Additions） | GitHub のアカウント無しで入れる画面、ADMIN_SECRET での設定、最初の管理者の作成 | 記録:「案 B（Sveltia CMS Additions）の準備」 |
| 自動で公開（Cloudflare Pages） | 保存の commit ごとに本番の構築が自動で走り、公開に反映 | 記録: 上の 2 行と「CMS から施工実績の説明を編集 → … → サイトに反映」 |
| 写真の自動の圧縮・WebP・向きの補正・位置情報の削除 | 公開版: WebP 1920×2560、約 788〜800 KB、EXIF・GPS なし、縦向きが正しい（元の合成画像には架空の位置情報を入れてあった）。GitHub に保存された時点でも WebP・EXIF/GPS なし | 記録:「上の写真の公開版の実測」（合格）。GitHub 上の画像は「GitHub に保存された画像」の行で、**ChatGPT 側の解析・オーナー報告。Claude 側の独立の検証はまだ** |
| 既存の施工実績の文章の編集（hosted の Pages CMS の経路） | 説明を編集 → 保存 → 自動公開。ファイル名は保たれ重複なし。**確かめたのは hosted の Pages CMS（app.pagescms.org）の経路で、写真の 413 のため今はお客様向けの第一候補ではない**（第一候補は Sveltia CMS + Additions） | 記録:「CMS から施工実績の説明を編集 → GitHub に保存 → Cloudflare が自動で公開 → サイトに反映」（commit 274c2fb、deploy 8e60bafb） |
| 納品時の項目を CMS で保存できるようにした修正（UUID） | 納品時の id が `job-1` 形式で保存できなかった問題を UUID に置き換えて解決 | 記録:「既存の施工実績の編集（初回）」「UUID 修正の反映」（PR #391、commit 7090883） |
| 公開されるのは表示中の写真だけ | 非公開の施工実績の写真・どこからも使われない画像は公開されない | 記録:「公開前の確認（実データでの構築）」 |
| 失敗しても途中まで書かれていない（1 件） | iPhone の保存失敗（Load failed）の後、GitHub に部分的な保存なし | 記録:「上の保存失敗による部分的な保存の有無」 |
| 分かった制約とその解決 | hosted の Pages CMS は約 3.3 MB を超える写真で 413 → ブラウザで縮める Sveltia CMS に替えた。Additions の設定の 403 は公式の 1.0.2 で解決 | 記録: STEP 9 の行、「Additions のセットアップ『GitHub に接続』」。[`cms-upload-limit-options.md`](cms-upload-limit-options.md)、[`cms-additions-rate-limit.md`](cms-additions-rate-limit.md) |

### B. 作ってローカルで試験しただけ（本番の環境では未確認）

| 項目 | 状態 | 根拠 |
|---|---|---|
| 施工実績ごとの頁・title・説明文・sitemap・robots・構造化データ | 実装済み。**既定は検索に出さない（`seo.indexing: "off"`）**。架空の店では on にできない | PR #406、`experiments/pages-cms/seo.ts` |
| 公開前の自動の点検（SEO checker） | 実装済み。題名・説明の重複、リンク切れ、alt、構造化データと本文の一致、非公開の住所などを日本語で報告し構築を止める | PR #413、`experiments/pages-cms/seo-check.ts`。実環境の構築ではまだ動かしていない |
| 住所の表示・非表示の切り替え | 実装済み（「住所をサイトに表示する」、既定オン） | PR #409、`pages-config.ts`・`content-model.ts` |
| Cloudflare Web Analytics（同意の後だけ） | 実装済み。`consent: true` が無いと構築が止まる。架空の店では不可 | PR #410、`experiments/pages-cms/analytics.ts` |
| 問い合わせの導線（電話・メール・LINE のリンク） | 実装済み（PR #415、2026-11-29 マージ）。CMS の欄に入れたものだけボタンになる。架空の店では出ない | `experiments/pages-cms/inquiry.ts` |
| 店の頁の CSP | 作業中（今の店の頁には CSP が無い。`analytics.ts` の注記）。管理画面（`/admin/`）の CSP は試験で使用中 | `sveltia-config.ts` |
| 頁のデザインの細部 | PR #411（写真の枠・問い合わせの枠） | — |

### C. 未確認・契約の後に行う

| 項目 | なぜ未確認か | 根拠 |
|---|---|---|
| **編集者（editor）の権限での保存** | 成功した保存の commit の実行者は `trial-admin`（管理者） | 記録: commit 5709a4a の行 |
| iPhone の HEIC の写真（実機） | 本物の HEIC で試していない（試験データの HEIC は偽物） | 記録:「技術的な実現性」の段落、owner sheet 付録 A.0 |
| iPhone の Safari での保存 | 成功は Brave。Safari は未記録 | 記録 |
| 利用者の管理（viewer の拒否・無効化・削除・パスワードの再設定） | 手順は用意済み、未実施 | [`cms-additions-trial-steps.md`](cms-additions-trial-steps.md) §6.3 |
| Sveltia で保存した後の Pages CMS との両立 | 試していない | — |
| 公開までの所要時間 | 未計測 | 記録:「公開までの所要時間」 |
| 構築の失敗で前のサイトが残ること・rollback | 実環境では未試験（Cloudflare の文書とローカルの試験だけ） | 記録:「残りの確認（未検証）」 |
| GitHub に保存された画像の独立の検証 | ChatGPT 側の解析のみ | 記録 |
| 独自ドメイン | 試験は `*.pages.dev` だけ | 記録: 環境 |
| Search Console・Google ビジネスプロフィールをお客様の名義で | 方針だけ（[`seo-standard.md`](seo-standard.md) §7・§8） | — |
| 問い合わせフォーム（段階 2: Pages Functions + Turnstile + Email Service） | 研究中。Email Sending は Beta | [`seo-keyword-and-inquiry-standard.md`](seo-keyword-and-inquiry-standard.md) §3.2 |
| hosted の Pages CMS の商用の条件 | 問い合わせ未送信 | [`pages-cms-hosted-terms.md`](pages-cms-hosted-terms.md) §6 |

### D. 提供しない・範囲の外

| 項目 | 根拠 |
|---|---|
| 継続の検索対策（記事作り・順位の監視・毎月の分析と報告の作業） | [`seo-standard.md`](seo-standard.md) §14.1 |
| 検索順位・表示回数・問い合わせ件数の保証、期日の約束 | 同 §12.1 |
| Google ビジネスプロフィールの継続の管理・口コミの返信の代行を買い切りに含めること | 同 §14-5・§14.1 |
| 有料のサービス（有料の広告・リンクの購入・有料の計測・有料プランへの切り替え） | [`seo-customer-manual.md`](seo-customer-manual.md) §7 の表 |
| 架空の施工事例・口コミ・地域名だけ替えた頁の量産 | [`seo-standard.md`](seo-standard.md) §1.3 |

## 2. 話すときの言い方（約束をしない）

言ってよい（事実として）:
- 「架空の店で、iPhone から写真つきで施工実績を登録し、自動でサイトに出るところまで試しました。写真は自動で小さくなり、位置情報も消えていました（管理者の権限で試した結果です）」
- 「お店の方は GitHub を覚えなくても、ID とパスワードで入れる方式を試しています」
- 「Google の公開の指針に沿って、施工実績ごとの頁や検索向けの情報を自動で作る仕組みを用意しています。本番で検索に出すのは、内容をご確認いただいてからです」
- 「使っている部品は無料の枠で動く設計です。ただし各社の無料の条件が将来も続くとは言えません」
- 「独自ドメインを取る場合は、その費用はかかります（金額はまだ調べていません）」

言わない（約束になるもの）:
- 「無料でずっと使えます」「順位が上がります」「何日で反映します」
- 「HEIC もそのまま使えます」（実機で未確認）、「編集者の権限でも問題なく保存できます」（未確認）
- CMS を含む料金・範囲・保守の有無（合意の前）
- 2FA（二段階認証）が使える（Additions には今は無い。[`cms-auth-choice.md`](cms-auth-choice.md) §2.3）

聞かれたら:
- 「止まったらどうなる？」→ 前に公開していた頁はそのまま残る設計です（Cloudflare の仕組み。実環境の失敗の試験はこれから）。
- 「誰の持ち物？」→ お客様の名義の GitHub と Cloudflare に置く方針です。Second Root は引き渡しの後に何も持たないのが原則です（[`cms-delivery-standard.md`](cms-delivery-standard.md)）。

## 3. お客様に決めていただくこと（明日聞く・持ち帰る）

1. **ドメイン**: 独自ドメインを使うか。使うなら名義（お客様）、どこで取るか、既にお持ちか。
2. **アカウントの名義**: お客様の名義で GitHub（Organization か個人）・Cloudflare・Google（Search Console）・Google ビジネスプロフィールを作れるか。誰の端末・メールで作るか（2FA の設定と復旧用コードの保管を含む）。
3. **写真と文章**: 施工実績の写真・説明・店の紹介文・営業時間・住所を出すか（住所の表示の切り替え）・電話・LINE の有無。誰が用意するか。
4. **編集する人**: 管理者 2 人（互いにパスワードを戻せるように）と、編集者の人数。
5. **問い合わせの方法**: 電話・メール・LINE のどれを出すか。フォームの希望（段階 2 は未確認の技術を含む）。
6. **閲覧数の計測**: Cloudflare Web Analytics を入れるか（同意の後だけ有効）。
7. **公開の時期と検索に出す時期**: 内容の確認の後に検索に出す。

## 4. 実演の段取り（オーナー）

- 見せるのは架空の店のサイト `https://sr-cms-trial-autocare.pages.dev`（頁の上に「提案用デモ（架空の店）」）。
- 管理画面での実演は**オーナーが操作**する。`ADMIN_SECRET`・パスワードは画面に出さない（[`cms-additions-trial-steps.md`](cms-additions-trial-steps.md) の「秘密の扱い」）。
- 実演で保存すると試験用 repo に commit が増え、公開サイトが変わる。架空の内容だけにし、終わったら CMS で消すか非表示にする。
- 通信が不安定なら、保存は見せずに、記録の commit と公開の写真を見せる。

## 5. 整合性の監査（お客様向けの文書・CMS の文書 と develop の実装）

2026-11-29、origin/develop `dd20fb72` の `experiments/pages-cms/*.ts` と `delivery-template/` を読んで照合した。**直すべき食い違い**:

| # | 文書の記述 | 実装・事実 | 直し方 | 重さ |
|---|---|---|---|---|
| 1 | [`seo-customer-manual.md`](seo-customer-manual.md) 冒頭・§5・§7 が「1 回払いに含む」「初めの設定は Second Root がお手伝いします（納品の範囲）」と範囲を言い切っている | CMS の範囲・契約は未合意（Issue #380） | **2026-11-30 対応済み**: 手引きの冒頭に「案（契約前・範囲は未確定）」。「1 回払いに含む」を外し、§7 を「仕組みとして用意しているもの／契約で決める項目の例／方針として含めないもの」に分けた。§5 の GBP の初期設定も「契約で決める」に | 済 |
| 2 | 手引き §2-3「Second Root の仕組みでも、AI の画像は施工実績に使えません」 | `photos.ts` が止めるのは、**納品した生成画像とバイト単位で同じもの**だけ（`CONTENT_GENERATED_AS_SHOP`。注記に「a re-encoded or edited copy … is not caught」）。お客様が別に作った AI 画像は見分けられない | **2026-11-30 対応済み**: 「AI で作った画像はアップロードしないでください。自動で止めるのは納品した生成画像とまったく同じファイルだけ」に | 済 |
| 3 | 手引き §8「止まった理由は日本語で出ます」 | 日本語の理由は `build.mjs` の構築の記録（Cloudflare Pages の構築ログ）に出る。CMS の画面には出ない。編集者（Additions のアカウント）は Cloudflare を見られない。実環境での構築の失敗も未試験 | **2026-11-30 対応済み**: 手引き §8 に、理由は Cloudflare の構築の記録に出る（CMS には出ず、CMS では保存成功に見える）、見るのは Cloudflare に入れるお店の管理者（Second Root かは契約で決める）、前のサイトが残るのは Cloudflare の文書の仕組みで実際の失敗では未確認、と書いた | 済 |
| 4 | [`seo-standard.md`](seo-standard.md) §11.1「文字数の下限は設けない」 | `seo.ts` `WORK_INDEX_RULES.minDescriptionChars: 30`（手引き §1.1 の「30 字以上」はこちらと一致） | **2026-11-29 対応済み**（§11.1 を社内の規則 30 字として記載） | 済 |
| 5 | seo-standard §3.3 施工実績の title `{vehicle}の{service}｜{店名}` | `seo.ts` は `{車種}｜{施工種別}の施工実績｜{店名}`（[`seo-keyword-and-inquiry-standard.md`](seo-keyword-and-inquiry-standard.md) 表 C は実装と一致） | **2026-11-29 対応済み** | 済 |
| 6 | seo-standard §10.2「Pages の Metrics → Enable で次のデプロイから自動で断片が入る」 | 実装は `site.config.json` の `analytics.cloudflare.{token, consent}` から手動の beacon を入れる（`analytics.ts`）。ダッシュボードのワンクリックを使うと、同意の検査と架空の店の拒否を通らずに断片が入り、二重の計測にもなりうる | **2026-11-29 対応済み**（seo-standard §10.2 と [`cms-delivery-standard.md`](cms-delivery-standard.md) §3.5） | 済 |
| 7 | `delivery-template/README.md`「customer edits … in Pages CMS」、HEIC は「互換性優先」に、Cloudflare は「Not yet tried on a real Pages project」 | 納品の第一候補は Sveltia CMS + Additions（`admin/`、`sveltia-config.ts` は HEIC を受け付けブラウザで WebP にする設定。実機は未確認）。Cloudflare Pages は 2026-11-28 に実環境で動いた。README の表に `admin/`・`site.config.json` の `sveltia`・`analytics` の欄が無い | **2026-11-30 対応済み**: README を Sveltia CMS + Additions（Pages CMS は任意）に。`admin/` の行、`site.config.json` の `sveltia`・`seo`・`analytics`（ワンクリックは使わない）、`content/shop.json` の問い合わせの欄、HEIC（Sveltia はブラウザで変換・実機は未試験、「互換性優先」は変換されない経路だけ）、2026-11-28 の実環境での使用 | 済 |
| 8 | `photos.ts` `CONTENT_PHOTO_HEIC` の案内（「互換性優先」にして撮り直す） | Sveltia の経路では HEIC はアップロード前に WebP になる設定（未検証）。この案内は Pages CMS か GitHub に直接上げた場合だけに当たる | 実機の HEIC の試験の後に、案内の文を経路に合わせて見直す | 低 |
| 9 | 手引き §6 のプライバシーの文（IP はデータセンターで破棄、データは別の国で処理されうる） | **最初の監査の「出典が repo に無い」は誤り**。出典は `experiments/pages-cms/analytics.ts`（約 69 行目の `ANALYTICS_PRIVACY_NOTE_JA` の注記）に Cloudflare の speed/observatory/rum-beacon の頁（RUM beacon／Observatory の頁）として挙がっていた。直すべきは、手引きと標準の文書にその出典が書かれていなかった点だけ | **2026-11-29 対応済み**: seo-standard §10.2 と `analytics.ts` の注記にその文の出典 https://developers.cloudflare.com/speed/observatory/rum-beacon/ を明記。2026-11-30 に手引き §6 にも出典を追記 | 済 |
| 10 | seo-standard §6.3・§6.4（公開画像を `/{種別}/{slug}-{n}.webp` の名前で、`srcset`・LCP 画像の `fetchpriority`） | 実装は元のファイル名（例 `img_4001.webp`）、`srcset` なし（`auto-site.ts`） | お客様向けの文書には出ていない。標準を「未実装（次の作業）」と書くか実装する | 低 |
| 11 | [`cms-sveltia-additions-evaluation.md`](cms-sveltia-additions-evaluation.md)・[`cms-upload-limit-options.md`](cms-upload-limit-options.md)・[`cms-auth-choice.md`](cms-auth-choice.md) の「iPhone の実機は未検証」 | 管理者のアカウントで iPhone（Brave）の保存は成功（記録） | **2026-11-29 対応済み**（3 文書の冒頭に日付つきの注記） | 済 |
| 12 | [`cms-live-trial-owner-sheet.md`](cms-live-trial-owner-sheet.md) §1.1・[`cms-live-trial-confirmation.md`](cms-live-trial-confirmation.md) §1（個人アカウントの repo、Pages CMS の協力者、編集者は GitHub 不要の協力者） | 試験は Organization `sr-cms-trial` で行い、顧客向けは Additions に変えた（記録: 環境・案 A の中断） | **2026-11-29 対応済み**（両文書の冒頭に「置き換え済み」の注記） | 済 |
| 13 | 手引き §7「問い合わせの導線 — 未実装（今後の標準の予定）」 | PR #415 は 2026-11-29 にマージ済み（`inquiry.ts`：電話 `tel:+81…`・mailto（件名「お問い合わせ（店名）」）・LINE の公式のリンク、空の欄は出さない、架空の店は出さない） | **2026-11-30 確認済み**: 手引き §3.1・§7 は実装と一致（欄の名前・ボタンの名前・置き場所・CMS の入力の検査・公開前の点検） | 済 |

食い違いが無いと確かめたもの: 住所の切り替え（既定オン、頁と構造化データに出ない、点検はまったく同じ文字だけ＝手引き §3・§8 と一致）、頁の URL が施工実績の id で決まり編集で変わらない（`seo.ts` `workPath`、手引き §1.2）、非表示・削除で頁が無くなり sitemap から外れる（手引き §1.2）、説明が 30 字未満・重複なら頁は出るが noindex（手引き §1.1）、解析は同意が無ければ入らない（手引き §6）、デモは検索に出さない（`seo-check.ts` `SEO_FICTIONAL_ON`、手引き §7 の注記）。
