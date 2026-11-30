# 案件台帳（case ledger）の仕様 — 管理画面なしで使う、案件の記録の土台

- 位置づけ: 2026-11-30 のオーナー方針「Second Root を 見込み客 → 商談 → 契約 → 制作 → 納品 → 請求 → 入金 → 利益 の標準化した業務の仕組みにする」の Track A。
  **管理画面を作らずに**、1 件ごとの事実・作業時間・費用・書類の状態・改善の気づきを記録し、1 件あたりの時間と利益を実測で出す。
- 事前承認の範囲: 読み取りの調査、スキーマと仕様の設計、非公開の雛形、架空のデータでのローカル実装、テスト、feature ブランチへの push。
  **承認されていないもの**: 本番 DB の migration、デプロイ、お客様への連絡、価格・契約条件の決定。この文書は承認ではない。
- 実装: `lib/case-ledger/`（schema・check・aggregate・columns・workbook・xlsx・store・learnings）、CLI `scripts/case-ledger/cli.ts`、
  テスト `tests/unit/case-ledger/`（架空の案件 `CASEF-202612-001` のみ）。
- 顧客・見込み客の名前と実データは、この文書にも repo にも書かない。

## 0. 結論（4 行）

1. **正本は JSON（1 案件 = 1 ファイル `case.json`）**。Excel（.xlsx）は JSON から**生成する見る用のブック**で、同時に**新しい行を足す入力口**にもなる。取り込みは「行IDの無い行 = 新規として追記」だけで、既存の行の書き換え・削除はブックからは受け付けない。だから同じ数字を 2 か所に打つことがない。
2. 置き場は repo の外の **`~/second-root-business/`（0700、ファイルは 0600）**。repo には スキーマ・検査・架空のデータ・匿名化した学び だけを置く。git の作業ツリーの中と `~/sr-runs/` の下は置き場として拒否する（`ROOT_FORBIDDEN_*`）。
3. **人が決めることを AI が決めない**を検査で強制する: ヒアリングの「確定」は お客様 / オーナー が決めたものだけ、AI の下書きは確定にできない、価格・契約条件・お客様の希望を AI が下書きしない、書類の金額はオーナーだけが入力する。
4. 作業時間は **誰の時間（種類）× 何のため（目的）** の 2 軸で 1 行。オーナーの拘束・AI の処理・お客様待ち × 営業・この案件の制作・初回の研究開発・再利用できる資産 を、1 時間を二重に数えずに両方の軸で集計する。AI の時間は現金 0 円でも**利用枠（capacity）**を使うものとして記録する。

## 1. 調査（作り直さないもの・つなぐもの）

| 既存のもの | 中身 | この台帳との関係 |
|---|---|---|
| 本番の営業台帳 `supabase/migrations/20260927000000_sales_agent_core.sql` ほか | `sales_prospects.id`（uuid、候補）、`sales_outreaches.id`（uuid、接触。status = drafted / sent / replied / meeting / won / lost、`won_amount_jpy`）、`sales_demos.id`。管理画面 `app/admin/sales/**`（Today・送信・返信・商談・履歴）、`lib/sales/**` | **重複しない**: 候補の発見・送信・返信・商談の記録は営業台帳のまま。案件台帳は「商談以降の 1 件」の記録で、`links.sales_prospect_id` / `links.sales_outreach_id` で**一方向に**指す。DB の列は今は足さない（後で別の承認で migration） |
| `docs/design/sales-mvp-gap-2026-11-30.md`（origin/feature/sales-mvp-profit） | 12 月は店舗専用デモを送った候補を**非公開の CSV だけに記録**する（§2 順 3a・順 5 (b)）。見積・契約・請求の雛形が無い（順 6）。記録の形が未決（順 7） | 非公開 CSV の行は `links.private_csv_ref` で指す（DB の行が無い案件も持てる）。順 6 は「書類の状態」だけを持ち（条件は持たない）、順 7 の記録の形をこの台帳で決める |
| `docs/design/unit-economics-50k.md`（同ブランチ） | 実測 [M] と見積 [E] を分ける。工程の番号 S1〜S7（営業）・D1〜D10（納品）。§6「見積を実測に変える記録」 | 作業時間の `stage` はこの番号をそのまま使う。`basis: measured / estimated` を全ての時間と費用に持たせる。集計（§6）が §6 の表をそのまま埋める |
| `experiments/pages-cms/content-model.ts` | zod、1 件 1 ファイルの JSON、平らな値、実在の日付だけ通す `IsoDate`、制御文字の拒否 | 同じ型の作り（`IsoDate`・制御文字とマークアップの拒否）を使う |
| `lib/design-agent/commercial-research/schema.ts`（origin/feature/research-base-pr1-schema） | `schema: z.literal("..._v1")` で版を固定、`strictObject`、オーナーと AI の評価を分ける（`decided_by: "owner"`、AI は `advisory_only`）、公開に出すのは文字と数字と SHA だけ、`F` 付きの架空の ID（CQF01） | 版の固定（`sr_case_ledger_v1`）、`strictObject`、**決めた人の列を分ける**、架空の ID（`CASEF-`）、公開と非公開の分離を同じ型で採る |

表計算のライブラリ: `node_modules` に xlsx / exceljs / jszip / fflate などは**無い**。python の openpyxl も**無い**（pip も無い）。
依存を足さず、Node の `zlib` で ZIP を自前で書く最小の読み書き（`lib/case-ledger/xlsx.ts`、約 300 行）にした。`package.json` は変えていない。

## 2. 正本をどちらにするか

オーナーの希望: 人が見る・入れるのは Excel、機械には JSON / CSV。**どちらか 1 つを正本にし、もう一方は変換で作る**（二重入力をしない）。

| 観点 | (a) xlsx が正本 + JSON への変換 | (b) JSON / CSV が正本 + 生成した xlsx（採用） |
|---|---|---|
| 同時の編集 | Excel のファイル単位。Claude の CLI とオーナーの Excel が同じファイルを触ると、後から保存した方が黙って上書きする。行単位の衝突が見えない | JSON は CLI がロック（`CASE_LOCKED`）と版（`revision`、`REVISION_CONFLICT`）で守る。ブックには作った時の版が入り、古いブックからの書き換えは `STALE_WORKBOOK` で止まる |
| 検査 | セルは何でも入る。Excel のドロップダウンは手で貼り付ければすり抜ける。検査は変換の時にしかできず、壊れた正本が残る | 書く前に必ず zod と規則（`check.ts`）を通す。**不正な正本は存在できない**。ブックのドロップダウンは入力の助けで、守りは JSON 側 |
| git の差分 | xlsx は ZIP。差分が読めない。非公開の置き場を git で版管理しても履歴が役に立たない | JSON は整形済みで 1 行ずつ差分が出る。行は追記が基本なので、履歴がそのまま「いつ何を足したか」になる |
| 機械の読み取り | 変換のたびに Excel の癖（日付のシリアル値、全角、結合セル、ふりがな）を吸収する必要がある | 機械は JSON をそのまま読む。CSV は JSON から一方向に生成（`export-csv`） |
| オーナーの Windows の流れ | Excel を開いて打つだけ。いちばん慣れている | Excel を開いて**一番下の空いた行に打つ**のは同じ。保存の後に「取り込み」を 1 回（Claude に頼むか CLI）。取り込みで行IDが付き、ブックが作り直される |
| AI の安全 | AI がセルを書き換えても、誰が決めたかが残らない | 「決めた人」「入力した人」の列と規則が正本にあり、AI が確定・承認・金額を入れると書き込み自体が拒否される |

**推奨: (b)**。理由は、(1) 不正な状態の正本を作れない（検査が書き込みの前にある）、(2) Claude の CLI とオーナーの Excel が同時に触っても黙って消えない（版とロック）、(3) git で差分が読める、(4) オーナーの操作は「Excel で行を足す」のままで変わらない。
(a) の利点（Excel だけで完結）は、「ブックの新しい行を取り込む」入力口でほぼ取り戻せる。失うのは「Excel で既存の行を直す」ことで、これは意図して不可にした（直すときは新しい行で置き換えるか、`--accept-edits` を付けた取り込みで、古くないブックからだけ）。

## 3. 置き場と公開・非公開の分け方

```
~/second-root-business/                 0700（SR_BUSINESS_ROOT か --root で変更可。git の作業ツリーと ~/sr-runs の下は拒否）
  cases/<case_id>/case.json             0600  正本
  cases/<case_id>/case.xlsx             0600  生成したブック（見る用 + 新しい行の入力口）
  cases/<case_id>/files/                0700  非公開の根拠（写真・メール・署名済み PDF）。台帳の *_ref はここからの相対パス
  templates/case-ledger-template.xlsx   0600  空のブック（データなし）
  exports/*.csv                         0600  全案件の CSV（生成、一方向。UTF-8 BOM 付き・CRLF で Excel でも文字化けしない）
```

| 置く場所 | 置くもの |
|---|---|
| 非公開（上の置き場） | 実案件の `case.json`・ブック・根拠のファイル・CSV。案件名（店名を含んでよい）・非公開の詳細 |
| 公開の repo | スキーマ・検査・CLI・**架空の案件だけ**（`CASEF-`、`fictional: true`。テストが repo 内の案件ファイルが全て架空であることを確かめる）・匿名化した学び（§7） |

## 4. データの形

### 4.1 案件ID と既存の営業台帳への紐づけ

- `CASE-YYYYMM-NNN`（実案件、非公開の置き場だけ）／`CASEF-YYYYMM-NNN`（架空、テストと repo）。YYYYMM は案件を開いた月、NNN は月ごとの連番（`nextCaseId`）。`F` の有無と `fictional` が食い違うと拒否（`FICTIONAL_MISMATCH`）。
- 1 件の中の行IDは表ごとの文字 + 4 桁: H（ヒアリング）・M（素材）・X（仕様変更）・T（作業時間）・E（経費）・D（書類）・P（入金）・N（改善メモ）。外から指すときは `CASE-202612-001/T-0003`。
- `links`（どれも省略可）: `sales_prospect_id`（`sales_prospects.id`）、`sales_outreach_id`（`sales_outreaches.id`）、`private_csv_ref`（12 月の非公開 CSV の行）。
  **今は一方向**（案件台帳 → 営業台帳）。営業台帳の側から案件を指す列は、本番の DB の変更になるので作らない。将来つなぐなら `sales_outreaches` に `case_id text` を足す migration を別に承認してもらう（§10）。
- 公開に出す名前は `pseudonym`（例 `S380`、`F-bakery-1`）。店名は使わない。

### 4.2 表（全ての行は平らな値だけ: 文字・数・真偽・null）

平らにしたのは、同じ 1 行が JSON のオブジェクト・CSV の 1 行・Excel の 1 行に、入れ子の規則なしで対応するため。列の型・選択肢は zod のスキーマから自動で作る（`columns.ts`）ので、CLI・ブック・CSV がスキーマとずれることがない。

| 表 | 主な列 | 守ること（`check.ts` のコード） |
|---|---|---|
| 案件 | `case_id`・`title`（非公開）・`pseudonym`・`trade`・`stage`・`stage_history`（追記）・`opened_on`・`links`・`tax_treatment`（unknown / taxable / exempt、オーナーが決める） | 今の段階 = 履歴の最後（`STAGE_HISTORY_MISMATCH`）、日付の順（`STAGE_HISTORY_ORDER`）、戻りは注意（`STAGE_WENT_BACK`） |
| ヒアリング・仕様 | `topic`・`statement`・**`status`（confirmed 確定 / producer_proposal 制作側の提案 / unconfirmed 未確定）**・`source`（customer_words / owner_note / claude_draft）・`decided_by`（customer / owner）・`decided_on`・`evidence_ref`・`recorded_by`・`superseded_by` | 確定には決めた人と日付（`CONFIRMED_WITHOUT_DECIDER`）。AI の下書きは確定にできない（`AI_DRAFT_CONFIRMED`）。決めた人に claude は入らない（スキーマ）。予算・契約条件・お客様の希望を AI が下書きしない（`AI_PROPOSES_RESERVED_TOPIC`）。Claude が決定を書き写すときは根拠が要る（`AI_RECORDED_WITHOUT_EVIDENCE`）。未確定の行に決めた人を書かない（`DECIDER_ON_OPEN_ITEM`）。行は直さず、新しい行で置き換える |
| 素材 | `kind`・`status`（requested / received / verified / rejected）と各日付・`verified_by`（owner だけ）・`rights_holder`・`usage_consent`・`people_in_material`・`person_consent`・`consent_ref`・`file_ref`・`sha256` | 確認済みは、オーナーの確認・権利者が分かっている・使用の同意・人が写っていれば本人の同意、が全部そろったときだけ（`VERIFIED_WITHOUT_OWNER`・`MATERIAL_RIGHTS_INCOMPLETE`） |
| 仕様変更と承認 | `requested_by`（customer / owner / producer）・`summary`・`scope`（in_scope / out_of_scope / unknown）・`counts_as_revision`・`status`（proposed / approved / rejected / withdrawn / done）・`approved_by`（customer / owner）・`approved_on`・`estimate_minutes` | 承認・完了には承認した人と日付（`APPROVED_WITHOUT_APPROVER`）。契約の範囲内かと修正回数に数えるかはオーナーの判断で、決まるまで unknown / null |
| 作業時間 | `date`・`minutes`・**`kind`（誰の時間）×`purpose`（何のため）**・`stage`（S1〜S7・D1〜D10・OTHER）・`actor`・`basis`・`started_at` / `ended_at`・`ai_pool`・`ai_runs` | §4.3 |
| 経費 | `amount_jpy`・`category`・`paid_by`（second_root / customer）・`reimbursable`・`basis`・`receipt_ref`・`entered_by` | Claude が入れるのは領収書があるときだけ（`EXPENSE_WITHOUT_RECEIPT`）。お客様が払ったものは費用に入れないが、忘れないように記録する |
| 書類（見積・契約・請求・領収） | `kind`・**`status`**（not_started / drafted / sent / accepted / signed / rejected / void / paid）・`label`（着手金・残金など）・`amount_jpy_tax_included`・`entered_by`・`issued_on`・`due_on`・`related_doc_id`・`doc_ref` | **状態だけを持ち、条件は持たない**。条件の文面は `doc_ref` が指す非公開の書類にある。金額はオーナーだけ（`AMOUNT_NOT_OWNER_ENTERED`）。送付以降は発行日が要る |
| 入金 | `invoice_id`・`received_on`・`amount_jpy`・`method`・`confirmed_by`（owner だけ） | 請求書を指す（`PAYMENT_INVOICE_UNKNOWN`）。請求額を超えると注意 |
| 改善メモ | `area`・`observation`・`proposal`・`private_detail`（非公開）・`public_summary`（匿名）・`publishable` | 公開してよい行には匿名の要約が要り、名前・連絡先・URL・金額・住所が入っていると拒否（`LEARNING_NOT_ANONYMOUS`、§7） |

### 4.3 作業時間: 誰の時間 × 何のため

オーナーが挙げた 6 つ（オーナーの拘束・AI の処理・お客様待ち・初回の研究開発・再利用できる資産の開発・この案件の制作）は、**2 つの軸**になっている。6 つの並んだ箱にすると「オーナーが 1 時間デザインを審査した」が「オーナーの拘束」と「この案件の制作」の両方に入り、二重に数えてしまう。そこで 1 行に 2 つの列を持たせる。

| 種類 `kind`（誰の時間） ＼ 目的 `purpose`（何のため） | sales 営業 | case_production この案件の制作 | first_time_rnd 初回の研究開発 | reusable_asset 次も使う資産 | waiting 待ち |
|---|---|---|---|---|---|
| owner_bound オーナーの拘束 | ○ | ○ | ○ | ○ | — |
| ai_processing AI の処理（Claude・Codex・ChatGPT） | ○ | ○ | ○ | ○ | — |
| customer_wait お客様待ち（暦の時間、労働ではない） | — | — | — | — | ○ |

- 規則: お客様待ち ⇔ 目的は waiting（`WAIT_PURPOSE_MISMATCH`）、実行者と種類の一致（`ACTOR_KIND_MISMATCH`）、時計があれば分は時計を超えない（`MINUTES_EXCEED_CLOCK`）。
- **AI の時間の容量の費用**: 画像生成や Codex はサインインした CLI の利用枠で動き、現金は 0 円（unit-economics M4）でも枠を使う。AI の行には `ai_pool`（claude_subscription / chatgpt_subscription / api_metered / local / unknown）と `ai_runs`（実行の回数）を必須にし（`AI_POOL_MISSING`）、集計は枠ごとの分と回数を出す。現金の費用は経費の表にだけ入る。
- 「オーナーが Claude の作業を見張る時間」はオーナーの拘束として別の行に入れる（AI の処理の行と時間が重なってよい。軸が違うので二重には数えない: オーナーの時間の合計には AI の行は入らない）。
- `stage` は unit-economics の工程番号（S1 調査、S2 文面、S3 送信、S5 デモ、S7 商談前のやり取り、D1〜D10 納品）。工程ごとの実測が §6 の表をそのまま置き換える。

## 5. Excel との往復（`workbook.ts`・`xlsx.ts`）

ブックのシート: 説明・案件・ヒアリング・素材・仕様変更・作業時間・経費・書類・入金・改善メモ・集計・`_meta`（隠し）。

- 見出しは `日本語の名前 [機械の名前]`（例 `分 [minutes]`）。取り込みは角括弧の中で列を決めるので、列の並べ替えや幅の変更は構わない。
- 選択肢の列（種類・目的・状態など）と真偽の列には Excel のドロップダウンを付ける。日付と文字の列は「文字列」の書式にして、`2026-12-03` や `0012` が勝手に変わらないようにする（Excel のシリアル値や `2026/12/3`・`1,650円`・`はい / いいえ` も取り込みで読める）。
- 1 行目は固定、見出しは太字。
- 取り込み（`from-xlsx`）の規則:
  - 行IDが空の行 = 新規。次の行IDを付けて追記。記録した人・入力した人が空ならオーナー（ブックはオーナーの入力口なので）。
  - 行IDのある行は JSON と同じでなければならない（違えば `EDITED_EXISTING_ROW`。`--accept-edits` を付けると、ブックが古くない場合だけ反映）。
  - JSON にある行がブックから消えていたら拒否（`ROW_REMOVED_IN_WORKBOOK`）。知らない行ID（`UNKNOWN_ROW_ID`）、別の案件のブック（`WORKBOOK_CASE_MISMATCH`）、知らない列（`UNKNOWN_COLUMN`）も拒否。
  - 全部の問題をまとめて返し、**1 つでもあれば何も書かない**。通れば JSON を検査して書き、ブックを作り直す。`--dry-run` で書かずに確かめられる。
  - 取り込み済みのブックをもう一度取り込むと、新しい行に ID が無い・追記された行がブックに無い、で拒否される（同じ行を二度入れない）。
- 案件・集計のシートは取り込まない（案件の見出しの変更は CLI。集計は毎回作り直す）。
- 空の雛形（`templates/case-ledger-template.xlsx`）に案件シートと行を書いて `import-new` すると、新しい案件になる（雛形の `_meta` の案件IDが空であることを確かめる）。

## 6. 集計の定義（`aggregate.ts`）

| 値 | 定義 |
|---|---|
| 時間 | 種類 × 目的 の分の表、工程ごとの分。実測と見積の分（お客様待ちは除く）と `basis`（measured / estimated / mixed / none） |
| オーナーの時間 | 案件分 = 営業 + この案件の制作。研究開発込み = 案件分 + 初回の研究開発 + 再利用できる資産 |
| AI | 時間・実行回数・利用枠ごとの分と回数。現金の費用は常に 0（現金は経費の表） |
| 費用 | Second Root が払った経費（実測と見積を分ける）。お客様が払ったものは別に表示 |
| 売上 | **入金の合計（実測）**。契約額（署名済みの契約の金額）と請求額は別に表示。入金が無ければ「不明」 |
| 利益 | 入金 −（課税事業者なら 入金 × 10/110 の切り捨て）− 費用。**固定費の前**。消費税の扱いが unknown なら税込のままで計算して注意を出す |
| 時間あたり | 利益 ÷ オーナーの時間（案件分 / 研究開発込み の 2 つ）。AI の時間とお客様待ちは割る数に入れない |
| その他 | 使った修正回数（承認・完了で修正に数えるもの）、ヒアリングの確定 / 提案 / 未確定 の数（置き換えられた行は除く）、素材の状態と権利の未確認の数 |
| 全案件 | 足せる数だけ足し、時間あたりは合計から計算し直す（平均しない） |

注意（warnings）: `HOURS_INCLUDE_ESTIMATES`・`COST_INCLUDES_ESTIMATES`・`TAX_TREATMENT_UNKNOWN`・`REVENUE_NOT_RECEIVED`・`AI_POOL_UNKNOWN`。数字には必ず根拠の種類が付く。

## 7. 匿名化した学び（`learnings.ts`）

- 公開してよいのは改善メモの `public_summary` だけ（`publishable: true`）。出力は 匿名ラベル・業種・分野・**月まで**の日付・要約。
- 検査: URL・メールアドレス・電話番号・金額（円・万円）・Instagram のハンドル・実案件ID・住所（〒・郵便番号・都道府県〜市区町村）・**案件名とその一部**が入っていれば拒否。これは見張りで証明ではない。Issue に貼る前にオーナーが読む。

## 8. CLI（`scripts/case-ledger/cli.ts`）

```
npx tsx scripts/case-ledger/cli.ts init | template
npx tsx scripts/case-ledger/cli.ts new --title T --pseudonym P --trade bakery --opened 2026-12-03 [--prospect-id UUID] [--csv-ref REF]
npx tsx scripts/case-ledger/cli.ts add time --case CASE-202612-001 date=2026-12-03 minutes=45 kind=owner_bound purpose=case_production stage=D1 actor=owner basis=measured "started_at=2026-12-03 10:00" "ended_at=2026-12-03 10:45"
npx tsx scripts/case-ledger/cli.ts add expense|material|hearing|change|doc|payment|note --case ID key=value ...
npx tsx scripts/case-ledger/cli.ts stage --case ID --to meeting --on 2026-12-05
npx tsx scripts/case-ledger/cli.ts validate [--case ID]
npx tsx scripts/case-ledger/cli.ts aggregate [--case ID] [--json]
npx tsx scripts/case-ledger/cli.ts to-xlsx --case ID | from-xlsx --case ID --in FILE [--dry-run] [--accept-edits] | import-new --in FILE
npx tsx scripts/case-ledger/cli.ts export-csv | learnings [--case ID]
```

全ての書き込みは 検査 → 版の確認 → ロック → 一時ファイル → rename。終了コード 0 成功・1 拒否・2 使い方の誤り。

## 9. 営業・制作・満足・利益への効き

| 対象 | 何が効くか |
|---|---|
| 営業 | 営業台帳の ID か非公開 CSV の行で案件を始められ、営業の時間（S1〜S7）が案件ごとに残る。60 接触で 1 件の場合の営業の時間の重さ（unit-economics §3.2）を実測で確かめられる |
| 制作 | 素材の依頼 → 受領 → 確認と権利・同意が 1 行で見え、権利の未確認の素材を使う事故を防ぐ。お客様待ちが別の軸で数えられるので、納期の遅れが「誰の時間」によるかが分かる |
| 顧客満足 | お客様の言葉（確定）・制作側の提案・未確定 が混ざらない。仕様変更と承認の履歴、修正回数の消化が残るので「言った・言わない」と範囲外の作業の持ち出しを防ぐ |
| 利益 | 入金・費用・オーナーの時間から 1 件の利益と時間あたりを実測で出し、初回の研究開発と再利用できる資産の時間を分ける（2 件目以降が速くなる分が見える）。AI の利用枠の使用も残る。12/30 の A/B/C/D 判定に「1 件の時間あたりの手元の額」を添えられる |

## 10. まだ確かめていないこと・次の段

- **本物の Excel で開いた確認をしていない**。生成したブックは ZIP の整合性と全 XML の整形式を python の標準ライブラリで確かめ、自前の読み取りで往復を試験したが、Windows の Excel・Mac の Numbers・LibreOffice・Google スプレッドシートで開く・保存する・取り込む の確認は未実施（この環境に表計算のアプリが無い）。最初にオーナーの Excel で雛形を開き、1 行足して保存したファイルを取り込む試験が要る。
- Windows から `\\wsl.localhost\<distro>\home\...\second-root-business\` のブックを Excel で直接開いて保存できるか、開いている間に取り込みがブックを作り直すときのロックの挙動は未確認。うまくいかなければ「ブックを Windows 側に書き出す → 保存 → 取り込み」の 2 段にする。
- 依存を足さなかったので、xlsx の読み取りは最小限（数式は計算しない、書式は読まない、zip64・暗号化は拒否）。より広い互換が要るなら exceljs などの追加をリードに相談する（`package.json` は未変更）。
- 営業台帳から案件を指す列（`sales_outreaches.case_id` など）は本番 DB の migration になるので作っていない。必要になったら別の承認で。
- 改善メモの匿名化の検査は見張りで、固有の言い回し（商品名・地名の一部など）は拾えないことがある。
- 固定費（定額の契約）を 1 件に配る計算は入れていない（unit-economics §3.1 の F が repo に記録が無い）。
- 実案件の記録はまだ 0 件。置き場 `~/second-root-business/` に空の雛形だけを作った。
