# 営業 MVP の棚卸しと未接続の一覧（2026-11-30、12 月の営業実験の前）

- 位置づけ: Issue #263（営業 MVP）と Issue #235（North Star）の**読み取りだけの棚卸し**。新しい仕組みの提案ではない。
  2026-12-01〜12-30 の 30 日営業実験（Issue #263 の 2026-11-24 のオーナー指示）を、**今ある成果物で始めるための最小の接続**を決めるための資料。
- 調べたもの: origin/develop `2ac3183d` と origin/main `fe388c3c`（本番 `secondroot.jp` の元）、`.ai/tasks.json`・`.ai/progress.md`・`.ai/blockers.md`、
  `docs/MVP_SPEC.md`、`docs/operations/first-client-pipeline.md`・`sales-mvp-runbook.md`・`staging-first-shop.md`、Issue #263 / #235 の最新コメント、
  `app/admin/**`・`lib/sales/**`・`scripts/sales/**`・`ops/sales-agent/**`。
- 実店舗・見込み客・顧客の名前はこの文書に書かない（公開 repo）。非公開の草稿は「候補 A」「候補 B」と書く。
- この文書は承認ではない。本番・Staging・DB・DNS・送信・画像生成・root の操作は、どれも個別のオーナー承認が要る（AGENTS / CLAUDE.md、`docs/operations/claude-autonomy.md`）。

## 0. 結論（3 行）

1. **本番（main、2026-10-01 の版）に、候補 → 下書き → テンプレのデモ URL → 手動送信 → 送信済み → 返信・商談の記録までの営業の台帳はすでに動いている**。develop の 2 か月分（版のデモ・送信承認・facts の保存先など、migration 16 本）は本番に出ていない。
2. 12 月の実験を止めているのは**コードではなく**、(1) 公開サイト・営業文・見積・契約の条件の整合が未確認（公開の価格は「50,000 円 税別・税込 55,000 円」のまま当面変えない、2026-11-30 のオーナー決定）、(2) 事実を確認済みの実店舗が 0 件、(3) 店舗専用デモを相手に見せる経路が本番に無い、(4) 本番に候補を入れる経路（Production の Routine）が動いているか記録で確かめられない、の 4 点。
3. 研究（IMAGE_FIRST・CMS・品質の証明）を待たずに、**「公開サイト・営業文・見積・契約の条件の整合の確認」＋「非公開デモのスクリーンショットを手で添付」＋「既存の実績・コンセプト作品の URL」＋「本番の台帳か非公開の CSV」**で 12/1 から営業できる。版のデモの本番化（runbook B-1〜B-6）は 12 月の必須にしない。

## 1. 工程ごとの現状

凡例: **本番** = main にあり secondroot.jp で動く／**develop** = develop にマージ済み・本番未反映／**ローカル** = ローカルの試験・E2E だけ／**無し**。

| 工程 | 何があるか | 状態 | テスト | 12 月に足りないもの |
|---|---|---|---|---|
| 1. 候補の発見 | ingest API（`lib/sales/ingest.ts`）、検証・重複・DNC・1 日 5 件・チャネルの決定（MVP_SPEC §3）、Operational Claude の `ops/sales-agent/RUN_PROMPT.md` | **本番**（migration 16 本、HUMAN-007 で 14/14 PASS。デプロイ済みで、ログイン・非管理者の拒否・token ありの ingest の smoke test の結果は記録に無い） | unit・integration・e2e（`today.spec.ts` ほか）、Staging 実走（DEV-016） | 除外リスト（`20261018000000`）・探索段階の既知判定（`20261019120000`）は **develop だけ**。**本番の Routine を動かした記録が無い**（HUMAN-007 の残りの項目のまま）。管理画面から候補を手で足す画面は無い（ingest だけ） |
| 2. 店舗の調査・事実 | `facts-pack.json`（`real-shop-demo-workflow.md` §2）、オーナー承認の日本語訳（`ja-renderings-check.ts`）、hosted の facts の保存先（DEV-263f/h/k） | facts pack の形式と検査は **develop**。hosted の保存先は **develop**（runbook B-1 の 5・7・9 が未適用） | unit・integration・ローカル E2E 2/2（2026-11-19） | **オーナーが値を確認した実店舗の facts pack が 0 件**。候補 A・B はどちらも営業時間などの HOLD のまま（Issue #263 2026-11-15〜19） |
| 3. 店舗専用デモ | (a) テンプレの React デモ `/demo/[publicToken]`（bakery / baked_goods / cafe、送信済みの後 30 日だけ公開、noindex） (b) 写真なしの B 方式の頁（`comp-lane.ts`・`comp-copy.ts`）と v2 の包み（`package-local.ts`） (c) IMAGE_FIRST の worker・事前許可（#325 / #326 / #328 / #330 / #331） | (a) **本番** (b) **develop**、候補 A・B の非公開の草稿あり（どちらも HOLD・営業不可） (c) **実機で稼働中**（下の注 *1。repo の文書の「未導入」は古い） | (a) e2e `demo.spec.ts` (b) ローカルの comp-lane PASS（候補 A v13） (c) unit・リハーサル（`first-client-pipeline.md` §5） | (a) はテンプレで店ごとの個性が薄い（Issue #235 の「量産テンプレでは営業価値がない」） (b) 公式の制作経路は IMAGE_FIRST で、B 方式は「オーナーが明示したときだけの研究・暫定」（#351）。**営業用に使うならオーナーの採否が要る** (c) 実画像生成はオーナーの 11-24・11-27 の指示で停止中。**依頼のファイルを置かない**（置けば timer が拾う、注 *1） |
| 4. 共有 URL | 版を固定した共有 URL（別 origin・sandbox・CSP・期限・取り消し、DEV-196g） | **develop**（旗 off、DB スイッチ false） | ローカル E2E 2/2（cookie なしの別ブラウザで承認版を表示）。CI は Storage が無いので skip | runbook **B-1〜B-6 がすべて未適用**（migration 9 本・private bucket・成果物の origin の DNS・Vercel の環境変数・DB スイッチ・実店舗）。Staging の Supabase 管理 API は 401（HUMAN-015）。さらに main は develop から約 2 か月遅れで、本番に出すには develop → main の release と、その前の migration 16 本（`20261009000000`〜`20261117000000`）が要る |
| 5. 営業文 | 下書き（`lib/sales/prepare.ts`、Routine が作る）、`lib/sales/messages.ts`（デモ URL・注記・配信停止の文を必ず付ける） | 下書き・送信画面は **本番**。送信前の文面の編集と送信承認（DEV-195、`20261107000000`）・文章の監査（DEV-199e）は **develop** | unit・e2e（`email-send.spec.ts`・`instagram-send.spec.ts`） | **本番の文面は必ずテンプレのデモ URL を含む**（main の `app/admin/sales/page.tsx` が `demoUrl(item.demoToken)` を文面に渡す。`lib/sales/messages.ts` の `assertDemoUrl` は URL の形を確かめるだけ）。店舗専用デモを本番の送信画面から送る道は無い。公開サイトの価格表示は「50,000 円 税別・税込 55,000 円」（main・develop とも `components/home/Pricing.tsx`）で、2026-11-30 のオーナー決定により**当面そのまま**。営業文・見積・契約がこれと一致しているかは未確認（§2 の順 1）。見積・契約・請求の雛形は repo に無い |
| 6. 管理画面での確認 | Today のカード、プレビュー `/admin/preview/[prospectId]`、DNC、履歴 | **本番**（DEV-008・013・014・018）。選定理由・出典の表示（DEV-194）・版のプレビューと品質承認（DEV-196d）は **develop** | e2e（`admin.spec.ts`・`mobile-qa.spec.ts` ほか） | 本番では選定理由・出典がカードに出ない（DB の値はある）。12 月に必須ではない |
| 7. オーナーが送る・記録 | メールアプリを開く／Instagram の文面をコピーしてプロフィールを開く、「送信済み」の手動記録、返信・商談・成約・フォロー（MVP_SPEC §4・§5） | **本番** | e2e（`outcomes.spec.ts`・`follow-up.spec.ts`・`reply-management.spec.ts`） | 本番の台帳に入るのは ingest で入った候補だけ。実験の 60 件・作業時間・経費の記録先が未決（Issue #263 11-24 の提出物 4） |

## 2. 12 月の営業を止めているもの（営業への影響の大きい順）

| 順 | 未接続・不足 | なぜ営業に効くか | 最小の接続（新しい開発は要らない） | 誰が | 承認 |
|---|---|---|---|---|---|
| 1 | **公開サイト・営業文・見積・契約の条件が一致しているか未確認**。公開サイトは「50,000 円 税別・税込 55,000 円」・「制作事例掲載が条件」（`Pricing.tsx` の 実績制作、`Faq.tsx`）。11-24 には税込 50,000 円の決定があったが、**2026-11-30 のオーナー決定で、50,000 円は将来の固定の価格として扱わず、公開の価格は当面変えない** | 営業文から secondroot.jp を見た相手が、文面と違う金額・条件を見ないようにする。次の営業の開始の前に確かめる | **公開の価格に営業文・見積・契約を合わせる**（金額・税込／税別・範囲・修正・公開後の対応・納期・支払い・ドメインと公開環境の費用）。価格を変える案は別にオーナーへ出す（[`unit-economics-50k.md`](unit-economics-50k.md) §8.5）。参考（変更を出す場合の技術の注意）: 「税別」の印は全部のカードに共通の固定の文字（`Pricing.tsx` の `<span className="pr-tax-ex">税別</span>`）なので、`tax` の文字を替えるだけでは直らない。カードごとに税の区分を持たせる小さな部品の変更（実績制作だけ「税込」、シンプル 98,000 円・更新 198,000 円は税別のまま＝税込 107,800 円・217,800 円）を main への hotfix として用意し、オーナーの承認でデプロイ。掲載条件と CMS なしの扱いはオーナーが決める。営業文・見積も同じ文言にする | Claude（照合）＋オーナー（確定。価格の変更は別の案として） | 照合は承認不要。価格・公開サイトの変更は要 |
| 2 | **事実を確認した実店舗が 0 件** | 店舗専用デモも個別の提案文も、確認済みの事実が無いと作れない（Identity Lock・MVP_SPEC §7） | 既存の手順（`real-shop-demo-workflow.md` §2）で 10〜15 件の候補を非公開に調べ、デモを付ける 1〜2 件だけ facts pack をオーナーが 1 項目ずつ確認。HOLD の候補 A・B に固執しない（11-19 の指示） | Claude（調査・草案）＋オーナー（確認） | 要（事実の確定はオーナー） |
| 3 | **店舗専用デモを相手に見せる経路が本番に無い** | 「専用デモを見て、実績制作プラン（公開の価格）で正式制作」という訴求の核。共有 URL は B-1〜B-6 が未適用 | **共有 URL を待たない**: 承認した非公開の頁の PC1440 / SP390 のスクリーンショット（`comp-lane.ts` が撮るもの。写真なし）を、オーナーがメールに添付・Instagram の DM に画像で送る。本文に「提案用デモの画面です。公式サイトではありません」。デモが無い候補はデモを約束せず、既存の公開実績とコンセプト作品（secondroot.jp `/works/*`、本番に既にある）と無料の個別診断で接触する（11-24 の計画どおり） | オーナー（添付して送る） | 要（店ごとの品質承認と送信はもとからオーナー） |
| 3a | **本番の「送信済み」とフォローはテンプレのデモにつながる** | 本番で「送信済み」を押すと、その候補のテンプレのデモの 30 日の公開が始まる（MVP_SPEC §7 の `expires_at`）。5 日後のフォローメールの文面にもテンプレのデモ URL が入る | 店舗専用デモを送った候補は**非公開の CSV だけに記録**し、本番の「送信済み」とフォローを使わない。本番の台帳はテンプレのデモで接触する候補にだけ使う | オーナー | 不要（運用の決め事） |
| 4 | **店舗専用デモの制作経路の採否** | IMAGE_FIRST は公式の経路で、root の自動実行は実機で稼働しているが（注 *1）、実画像生成はオーナーの 11-24・11-27 の指示で止まっており、事前許可は 2026-12-01 16:21Z に切れる。B 方式は研究扱い | 12 月の 1〜2 件について、オーナーが (a) B 方式の写真なしの頁を「営業用の暫定」として認める、(b) IMAGE_FIRST の実画像生成の再開と、事前許可の更新（root の `standing`、`first-client-pipeline.md` §2 A）を承認する、のどちらかを選ぶ。どちらも既存のコードで足りる。**承認までは `~/sr-runs/requests/` に依頼を置かない** | オーナー（選択）→ Claude（制作） | 要 |
| 5 | **候補を本番の台帳に入れる経路が確かめられない**（Production の Routine は HUMAN-007 の残りのまま。管理画面に手で足す画面は無い） | 60 件の接触・返信・商談を同じ場所で数えるため | (a) オーナーが Production 用の Routine の environment（`secondroot.jp` だけの ingest の credential、bypass なし）を作り、`RUN_PROMPT.md` を手動で 1 回動かす、または (b) 12 月は**非公開の CSV／表計算を正本**にし、本番の台帳は ingest で入った候補にだけ使う（11-24 の提出物 4 が認める代替）。どちらでも開発は不要 | オーナー | (a) は要（本番の credential） |
| 6 | **見積・契約・請求の雛形が無い**（公開サイトの価格と条件に合わせる: 金額・修正 2 回・公開後 30 日・3〜5 週間・着手 50% / 公開前 50%・ドメインと公開環境の費用） | 返信から成約までの間に要る。Pricing の TERMS と一致させる | 非公開の雛形を 1 つ作る（repo に入れない。条件の文言だけ Pricing と照合） | Claude（草案）＋オーナー（確定） | 要（契約条件の確定） |
| 7 | **実験の記録の形が未決**（候補数・送信数・デモ数・返信・商談・見積・契約・入金・作業時間・経費、週次） | 12/30 の A/B/C/D 判定に要る | 週次の表を 1 つ決める（[`unit-economics-50k.md`](unit-economics-50k.md) §6 の週次の記録の表を含める）。顧客の情報は repo・Issue に書かない | オーナー＋Claude | 不要（非公開の記録） |

## 3. 12 月の必須にしないもの（研究・本番化は並行で続けてよい）

| 項目 | 今の状態 | 12 月の扱い |
|---|---|---|
| 版のデモの本番化（runbook B-1〜B-6、develop → main の release、migration 16 本） | develop・ローカル E2E 2/2 | 必須にしない。最初の返信・商談が出てから、Staging → Production の順に 1 段ずつ承認（`staging-first-shop.md`） |
| IMAGE_FIRST の autorun・事前許可・whole_page・素材の段（DEV-302 / 303 / 364） | 実機で稼働中・事前許可は 2026-12-01 16:21Z まで（注 *1）。実画像生成はオーナーの指示で停止中 | 品質研究として並行。営業の開始条件にしない（Issue #263 11-19・11-24）。事前許可の更新と実画像生成の再開はオーナーの承認 |

注 *1（IMAGE_FIRST の実機の状態。**セッションの記録による・この文書の作成時に再確認していない**。`systemctl list-timers` は権限で拒否された）:
以前の読み取りだけの確認（unit のファイルと `/etc`）の記録では、root の `sr-imagefirst-autorun.timer` が有効（10 分ごと）、`/etc/sr-design-worker/imagefirst-autostart.json` が `{"enabled": true}`、
事前許可のファイルが worker の commit `6429cf1b`・1 日 2 回・1 週 2 回・期限 `2026-12-01T16:21:22Z` を固定している。timer は `~/sr-runs/requests/` に新しく置かれた依頼を拾う（依頼 ID ごとに 1 回）。
repo の文書（`first-client-pipeline.md` §2 A・§3 など）の「実機は未導入」は古い。期限の更新も実画像生成も、オーナーの承認が要る（11-24・11-27 の指示で停止中）。
| 顧客名義の CMS（Sveltia CMS + Additions + Cloudflare Pages、DEV-380） | 架空の店で実環境の試験済み（`cms-live-trial-results.md`）。お客様の口座では未試験 | 実績制作プラン（公開の価格）の範囲に含めない（現行の Pricing は「CMSなし」）。CMS を望む相手は更新プランか個別見積 |
| 文章品質監査の 4 業種検証（DEV-199c）・新プロンプト（DEV-199f） | backlog / review | 待たない |
| CI で Storage 付き E2E を回す workflow の変更 | 未着手（オーナー承認事項） | 待たない |
| 管理画面の選定理由・出典の表示（DEV-194）、送信前の文面の編集と送信承認（DEV-195） | develop | 待たない（本番はメールアプリ・Instagram の画面で文面を直して送れる） |

## 4. 12/1 に使える既存の成果物（作り直さない）

- 本番の営業の台帳: `/admin/sales`（Today・送信画面・送信済み・返信・商談・履歴・フォロー）。
- 本番のテンプレのデモ: 送信済みの後に `/demo/[publicToken]` が 30 日公開。**本番の送信画面の文面にはこの URL が必ず入り、「送信済み」でその 30 日の公開が始まり、フォローメールにも同じ URL が入る**ので、店舗専用デモを送る候補では本番の送信画面を使わず、メールアプリ・Instagram で直接送り、**非公開の CSV だけに記録する**（本番の「送信済み」とフォローは使わない。§2 の順 3a。テンプレのデモ URL を店舗専用デモと称さない）。
- 公開の実績とコンセプト作品: secondroot.jp のトップの制作実績、`/works/*`（架空の店のコンセプト作品 3 件、noindex）。
- 写真なしの頁を作り、検査し、撮る道具: `second-root-design-director` スキル、`comp-lane.ts`（PC1440 / SP390）、`comp-copy.ts --audit`。
- 確認済みの事実の形式: `facts-pack.json`・`ja-renderings.json`（非公開、`~/second-root-shops/`）。

## 5. 最小の接続の順番（12/1〜12/7）

1. **公開サイト・営業文・見積・契約の条件の整合**（順 1）を確かめる。公開の価格は変えない。食い違いが無くなるまで送らない。価格の変更の案は別に出す。
2. 非公開に 10〜15 件を調べ、送信の可否（DNC・重複・チャネル・既存の送信済み 3 店と重ならないこと）を表にする（順 2・5）。
3. デモを付ける 1〜2 件の facts pack をオーナーが確認し、制作経路を選ぶ（順 4）→ 頁を作り comp-lane / comp-copy を通し、PC / SP のスクリーンショットをオーナーが承認（順 3）。
4. 残りの候補はデモなしの短い個別文面＋公開の実績・コンセプト作品の URL＋無料の個別診断で接触。
5. 見積・契約の雛形（順 6）と週次の記録（順 7）を用意。返信が来たら最優先で商談へ。

## 6. 根拠の場所

- 本番の内容: origin/main の `supabase/migrations/`（16 本、2026-09-27〜28）、`app/admin/sales/**`、`app/demo/[publicToken]/page.tsx`、`lib/sales/messages.ts`（`assertDemoUrl`）、`components/home/Pricing.tsx`。
- 本番の準備の記録: `.ai/blockers.md` HUMAN-007（2026-09-28、Production project・migration 16 本・14/14 PASS・デプロイ済み。smoke test の結果と Routine は記録に無い）。
- IMAGE_FIRST の実機の状態: 注 *1（セッションの記録、再確認していない）。
- develop だけのもの: `supabase/migrations/20261009000000`〜`20261117000000`（16 本）、`docs/operations/sales-mvp-runbook.md` B-1〜B-7（「どの段もまだ実施していない」）。
- ローカル E2E 2/2: Issue #263 の 2026-11-19 のコメント（develop `31f09ce9`、`tests/e2e/sales-mvp-flow.spec.ts`）。
- 12 月の実験の条件と価格の決定: Issue #263 の 2026-11-24 の 2 つのコメント。50,000 円を固定の価格にしない・公開の価格は当面変えない: 2026-11-30 のオーナー決定（PR #420）。
