# 店舗サイトの運用費用と無料枠（Sveltia CMS + Additions + Cloudflare Pages + GitHub）

- 位置づけ: Issue #380（DEV-380）。**社内の資料**。お客様への約束ではない（各社の料金・無料の条件は変わりうる）。
- 調べ方: **新しく調べていない**。この repo の文書がすでに引用している公式の上限だけをまとめた（各行に repo の文書の節を書く）。原文の参照日はその文書のとおり（2026-11-27〜29）。repo に出典が無いものは **未調査** と書き、数字を作らない。
- 前提の構成: お客様の GitHub（非公開の repo）＋お客様の Cloudflare（Pages と Additions の Worker・Durable Object）＋ Sveltia CMS（ブラウザで動く）。[`cms-delivery-standard.md`](cms-delivery-standard.md)。

## 0. 要点

- 調べた範囲では、**この構成は月額 0 円の無料枠で動く設計**（[`cms-auth-choice.md`](cms-auth-choice.md) §0・§6）。
- 無料枠を超えたときの Cloudflare Workers・Durable Objects の動きは、文書上 **課金ではなくエラーで止まる**（下の §2）。
- 費用がかかりうるのは主に、**独自ドメイン**（金額は未調査）と、誰かが**有料プランに上げたとき**。
- 無料が続くことは約束できない。Cloudflare の Free は Cloudflare の裁量で終了しうる（[`cms-auth-choice.md`](cms-auth-choice.md) §7、Cloudflare の規約 §2.6）。

## 1. 部品ごとの費用と無料の上限

| 部品 | 費用 | 無料の上限（引用元のまま） | repo の出典 |
|---|---|---|---|
| Cloudflare Pages（Free） | 0 円 | 構築 月 500 回、同時 1 つ、1 回 20 分まで、1 サイト 20,000 ファイル、1 ファイル 25 MiB、1 アカウント 100 プロジェクト | [`cms-live-trial-owner-sheet.md`](cms-live-trial-owner-sheet.md) §1.3「費用と無料の上限」、[`cms-live-trial-confirmation.md`](cms-live-trial-confirmation.md) §5 |
| 静的なファイルの配信 | 0 円 | 「Requests to static assets are free and unlimited.」 | [`cms-sveltia-additions-evaluation.md`](cms-sveltia-additions-evaluation.md) §3、[`seo-keyword-and-inquiry-standard.md`](seo-keyword-and-inquiry-standard.md) §3.1 (2) |
| Cloudflare Workers（Free、Additions の Worker） | 0 円 | 要求 100,000／日（UTC 0 時に戻る）、CPU 10 ms／要求、外への要求 50／回 | [`cms-sveltia-additions-evaluation.md`](cms-sveltia-additions-evaluation.md) §3、[`cms-auth-choice.md`](cms-auth-choice.md) §6 |
| Durable Objects（Free、SQLite 型だけ） | 0 円 | 要求 100,000／日、Duration 13,000 GB-s／日、行の読み 500 万／日、行の書き 100,000／日、保存 5 GB（合計） | [`cms-sveltia-additions-evaluation.md`](cms-sveltia-additions-evaluation.md) §3 |
| Sveltia CMS・Sveltia CMS Additions | 0 円 | MIT。Additions は「no subscription and no usage fees of its own」 | [`cms-auth-choice.md`](cms-auth-choice.md) §7、[`cms-upload-limit-options.md`](cms-upload-limit-options.md) §5 |
| GitHub Free の Organization | 0 円 | 「unlimited private repositories with a limited feature set」。外部コラボレーターは Free なら有料の席を使わない。Free の非公開 repo では Protected branches などが使えない | [`cms-auth-choice.md`](cms-auth-choice.md) §6・§3.5 |
| GitHub のファイルの大きさ | — | 「GitHub blocks files larger than 100 MiB.」、ブラウザから足すファイルは 25 MiB まで。**repo 全体の容量の上限は未調査** | [`cms-upload-limit-options.md`](cms-upload-limit-options.md) §3 |
| Cloudflare Web Analytics（任意） | 0 円 | 「Privacy-first, lightweight, accurate web analytics—for free」。データは過去 6 か月分を見られる | [`seo-standard.md`](seo-standard.md) §10.2、[`seo-keyword-and-inquiry-standard.md`](seo-keyword-and-inquiry-standard.md) §2.7 |
| Google Search Console | 0 円（無料の道具） | — | [`seo-customer-manual.md`](seo-customer-manual.md) §4 |
| Google ビジネスプロフィール | **未調査**（repo の文書に料金の記載なし） | — | — |
| LINE 公式アカウント（お客様が使う場合） | 月 0 円のプランがあると記載。中身は範囲外 | — | [`seo-keyword-and-inquiry-standard.md`](seo-keyword-and-inquiry-standard.md) §2.3 の 6 |
| 独自ドメイン | **費用がかかる見込み。金額は未調査** | — | — |

試験の実績: 架空の店の試験は無料枠（独自ドメインなし）で行った（[`cms-live-trial-results.md`](cms-live-trial-results.md) の「環境」）。使用量の実測は記録に無い（評価書 §3 の見込みは「1 店・編集者 1〜3 人なら 1 日数百要求程度、未検証」）。

## 2. 上限に当たったとき（文書に書かれていること）

| 部品 | 動き | repo の出典 |
|---|---|---|
| Workers（日の上限） | 「Cloudflare returns Error 1027」。**課金でなく停止** | [`cms-auth-choice.md`](cms-auth-choice.md) §6、評価書 §3 |
| Workers（CPU） | Error 1102「Worker exceeded resource limits」 | 評価書 §3 |
| Durable Objects | 「If you exceed any one of the free tier limits, further operations of that type will fail with an error.」「Daily free limits reset at 00:00 UTC.」 | 評価書 §3 |
| Pages（構築 月 500 回など） | **超えたときの動きは repo の文書に無い（未調査）** | — |
| Additions の Worker が止まったとき | 「people who are already signed in keep working until their GitHub token expires, which takes an hour at most.」。公開中のサイト（静的）は Worker と関係なく配信される | 評価書 §1.1 |

- Free のまま自動で課金に移るという記載は見つかっていない（**未確認**、[`cms-auth-choice.md`](cms-auth-choice.md) §6）。Workers Free にカードの登録が要るかも **未確認**（評価書 §9）。
- 注意: Sveltia は写真を約 2 MB ごとの組に分けて commit することがあり（[`cms-sveltia-load-failed.md`](cms-sveltia-load-failed.md) §1）、1 回の保存で commit が複数できると構築の回数が増えうる。1 回の保存あたりの構築の回数は **未計測**。

## 3. 費用が出うる場面

| 場面 | 費用 | repo の出典 |
|---|---|---|
| 独自ドメインを取る・更新する | かかる。**金額は未調査** | — |
| 誰かが Workers Paid に上げる | 「a minimum charge of $5 USD per month」 | [`cms-auth-choice.md`](cms-auth-choice.md) §6 |
| GitHub の有料プランに上げる | 料金は **未調査** | [`cms-auth-choice.md`](cms-auth-choice.md) §6 |
| 問い合わせフォーム（段階 2）で、確認済みでない宛先へメールを送る（例: 訪問者への自動返信） | Workers Paid が要る。有料は「3,000 included per month, then $0.35 per 1,000 emails」。確認済みの宛先への送信は全プランで無料 | [`seo-keyword-and-inquiry-standard.md`](seo-keyword-and-inquiry-standard.md) §3.1 (2) |
| 外部のフォームのサービス（標準では使わない） | 例: 上限を超えた分を課金するサービスがある | 同 §3.1 (3) |
| キーワード プランナー（標準では使わない） | Google 広告のアカウントと支払い情報が要る | [`seo-standard.md`](seo-standard.md) §2.2 |
| microCMS に替えた場合（今の構成ではない） | 超えると API が止まる・Team は有料 | [`cms-upload-limit-options.md`](cms-upload-limit-options.md) §6 |

## 4. 費用ではない「手間」

- Additions と Sveltia 本体の更新（Dependabot の PR のマージ、版と SRI の更新）。見積もりは 1 店 年 3〜20 時間（**見積もりで実績なし**、評価書 §6）。**保守の契約がある店だけ Second Root が行う**（オーナー決定 2026-12-23。契約が無い店の扱いは [`cms-delivery-standard.md`](cms-delivery-standard.md) の 4.11）。
- この手間は買い切りの料金に含めない（公開後の保守は別料金。オーナー決定 2026-12-23。同じ日に、当面は月額 0 円と決定。都度の料金は確認中）。それまでの扱い: 含めるかは、オーナーとお客様の合意で決める（[`seo-standard.md`](seo-standard.md) §14.1 の方針）。

## 5. お客様への言い方

- 言ってよい: 「調べた範囲では、各社の無料の枠で動く構成です。独自ドメインを使う場合は、その費用がかかります」「上限を超えたときは、請求ではなく一時的に止まる、と各社の文書に書かれています（一部は未確認です）」。
- 言わない: 「ずっと無料です」「費用は一切かかりません」。
