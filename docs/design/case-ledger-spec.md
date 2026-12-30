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
2. 置き場は repo の外の **`~/second-root-business/`（0700、ファイルは 0600）**。repo には スキーマ・検査・架空のデータ・匿名化した学び だけを置く。`$HOME` そのもの・git の作業ツリーの中・`~/sr-runs/` の下は置き場として拒否する（`ROOT_FORBIDDEN_*`）。
3. **人が決めることを AI が決めない**ための見張りを書き込みの前に置く: 書き込みには必ず実行者（`--by owner|claude` か `SR_LEDGER_ACTOR`、既定なし。Claude のセッションでは claude に固定し、金額・入金・契約・承認などオーナーだけの操作は本物の端末での打ち直しが要る、§4.5）が要り、記録した人の列はそこから付く。claude の書き込みでは、ヒアリングの「確定」・仕様変更の承認・書類の金額・入金・素材の確認・既存の行の書き換えを拒否する。AI の下書きは確定にできず、価格・契約条件・お客様の希望を AI が下書きしない。
4. 作業時間は **誰の時間（種類）× 何のため（目的）** の 2 軸で 1 行。オーナーの拘束・AI の処理・お客様待ち × 営業・この案件の制作・初回の研究開発・再利用できる資産 を、1 時間を二重に数えずに両方の軸で集計する。AI の時間は現金 0 円でも**利用枠（capacity）**を使うものとして記録する。

## 1. 調査（作り直さないもの・つなぐもの）

| 既存のもの | 中身 | この台帳との関係 |
|---|---|---|
| 本番の営業台帳 `supabase/migrations/20260927000000_sales_agent_core.sql` ほか | `sales_prospects.id`（uuid、候補）、`sales_outreaches.id`（uuid、接触。status = drafted / sent / replied / meeting / won / lost、`won_amount_jpy`）、`sales_demos.id`。管理画面 `app/admin/sales/**`（Today・送信・返信・商談・履歴）、`lib/sales/**` | **重複しない**: 候補の発見・送信・返信・商談の記録は営業台帳のまま。案件台帳は「個別に追う価値が出た 1 件」（返信が来た、店舗専用デモを作る、など。段階は `lead` から始まる）の記録で、`links.sales_prospect_id` / `links.sales_outreach_id` で**一方向に**指す。案件にならなかった候補の営業の時間は、月ごとの**営業プール** `CASE-POOL-YYYYMM`（§4.1）に入れる。DB の列は今は足さない（後で別の承認で migration） |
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
| AI の安全 | AI がセルを書き換えても、誰が決めたかが残らない | 書き込みごとに実行者を名乗らせ、「記録した人」「入力した人」の列をそこから付ける。claude の書き込みで確定・承認・金額・入金を入れると拒否する。**これは正直な間違い（AI のセッションが人の決めることを埋めてしまう）を止める見張りで、偽って `--by owner` を名乗る者を止める仕組みではない**（§4.4） |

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

**`case.json` を書くのは `lib/case-ledger/store.ts` だけ**（検査 → オーナーの関所 → 版 → ロック → 書き込み）。案件のフォルダに別のファイルを置く部品（ヒアリングの記録など）は中立の `lib/private-store/fs.ts` を使い、これは `case.json` とその一時・ロックのファイルを拒否する（`CASE_JSON_RESERVED`）。台帳に行を足す必要がある他の部品は、関所つきの API を使う: ヒアリングの写し（`docs/design/hearing-system.md`）は `appendHearingRows` だけ。写しの行（`evidence_ref = notes/hearing.json`）は**派生の行**で、ブックから直せない（`DERIVED_ROW_EDIT`）、`add hearing` で作れない（`DERIVED_ROW_VIA_ADD`）、Claude はオーナーが記録した行を置き換えない（`SUPERSEDE_OWNER_ROW_BY_CLAUDE`）。

## 4. データの形

### 4.1 案件ID と既存の営業台帳への紐づけ

- `CASE-YYYYMM-NNN`（実案件、非公開の置き場だけ）／`CASEF-YYYYMM-NNN`（架空、テストと repo）。YYYYMM は案件を開いた月、NNN は月ごとの連番（`nextCaseId`）。`F` の有無と `fictional` が食い違うと拒否（`FICTIONAL_MISMATCH`）。
- **営業プール** `CASE-POOL-YYYYMM`（架空は `CASEF-POOL-YYYYMM`）: その月の、案件にならなかった候補への営業の時間（目的は sales だけ）と営業の経費・メモを入れる 1 ファイル（CLI `pool --month 2026-12`）。お客様がいないので、ヒアリング・素材・仕様変更・書類・入金は持てない（`POOL_ROW_NOT_ALLOWED`・`POOL_PURPOSE_NOT_SALES`）。全案件の集計で、研究開発込みの時間あたりにだけ入る（§6）。
- 1 件の中の行IDは表ごとの文字 + 4 桁: H（ヒアリング）・M（素材）・X（仕様変更）・T（作業時間）・E（経費）・D（書類）・P（入金）・N（改善メモ）。外から指すときは `CASE-202612-001/T-0003`。
- `links`（どれも省略可）: `sales_prospect_id`（`sales_prospects.id`）、`sales_outreach_id`（`sales_outreaches.id`）、`private_csv_ref`（12 月の非公開 CSV の行）。
  **今は一方向**（案件台帳 → 営業台帳）。営業台帳の側から案件を指す列は、本番の DB の変更になるので作らない。将来つなぐなら `sales_outreaches` に `case_id text` を足す migration を別に承認してもらう（§10）。
- 公開に出す名前は `pseudonym`（例 `P2612-a`、`F-bakery-1`）。店名は使わない。Issue や PR の番号に見えるもの（`S380`・`#263`・`PR417`・数字だけ）、案件名と重なるもの、`private_terms` を含むものは拒否（`PSEUDONYM_IDENTIFYING`）。
- `private_terms`: 店名とその一部・人の名前・地名など、公開の学びに決して出してはいけない語の一覧（案件名とは別に、毎回照合する。§7）。**実案件では 1 語以上が必須**（`new --private-terms` か雛形の案件シート。空なら `PRIVATE_TERMS_EMPTY` で書き込みを拒否）。架空の案件は空なら注意だけで、その注意は `validate` のときだけ出す（追加や取り込みのたびには出さない）。営業プールは対象外。後から足す・外すのはオーナーだけ（CLI `terms --case ID --add "語;語" --remove "語"`、claude は `TERMS_BY_CLAUDE_ACTOR`）。

### 4.2 表（全ての行は平らな値だけ: 文字・数・真偽・null）

平らにしたのは、同じ 1 行が JSON のオブジェクト・CSV の 1 行・Excel の 1 行に、入れ子の規則なしで対応するため。列の型・選択肢は zod のスキーマから自動で作る（`columns.ts`）ので、CLI・ブック・CSV がスキーマとずれることがない。

| 表 | 主な列 | 守ること（`check.ts` のコード） |
|---|---|---|
| 案件 | `case_id`・`title`（非公開）・`pseudonym`・`private_terms`・`trade`・`stage`・`stage_history`（追記）・`opened_on`・`links`（営業台帳の ID・非公開 CSV の行・作成元の雛形の SHA-256）・`tax_treatment`（unknown / taxable / exempt、オーナーが決める）・`imports`（取り込みごとの印・足した行ID・オーナーが直した行と直す前の記録者） | 今の段階 = 履歴の最後（`STAGE_HISTORY_MISMATCH`）、日付の順（`STAGE_HISTORY_ORDER`）、戻りは注意（`STAGE_WENT_BACK`）、契約・入金・完了・失注・取り消しの段階を claude が記録しない（`STAGE_DECIDED_BY_CLAUDE`）、動いている案件が 60 日を超えて段階の変化なしなら注意（`OPEN_CASE_STALE`） |
| ヒアリング・仕様 | `topic`・`statement`・**`status`（confirmed 確定 / producer_proposal 制作側の提案 / unconfirmed 未確定）**・`source`（customer_words / owner_note / claude_draft）・`decided_by`（customer / owner）・`decided_on`・`evidence_ref`・`recorded_by`・`superseded_by` | 確定には決めた人と日付（`CONFIRMED_WITHOUT_DECIDER`）。AI の下書きは確定にできない（`AI_DRAFT_CONFIRMED`）。決めた人に claude は入らない（スキーマ）。予算・契約条件・お客様の希望を AI が下書きしない（`AI_PROPOSES_RESERVED_TOPIC`）。確定の行を Claude が記録することはない（`CONFIRMED_BY_CLAUDE`。Claude はお客様の言葉を根拠つきの「未確定」として書き、オーナーが確定の行を足す）。未確定の行に決めた人を書かない（`DECIDER_ON_OPEN_ITEM`）。行は直さず、新しい行で置き換える |
| 素材 | `kind`・`status`（requested / received / verified / rejected）と各日付・`verified_by`（owner だけ）・`rights_holder`・`usage_consent`・`people_in_material`・`person_consent`・`consent_ref`・`file_ref`・`sha256` | 確認済みは、オーナーの確認・権利者が分かっている・使用の同意・人が写っていれば本人の同意、が全部そろったときだけ（`VERIFIED_WITHOUT_OWNER`・`MATERIAL_RIGHTS_INCOMPLETE`） |
| 仕様変更と承認 | `requested_by`（customer / owner / producer）・`summary`・`scope`（in_scope / out_of_scope / unknown）・`counts_as_revision`・`status`（proposed / approved / rejected / withdrawn / done）・`approved_by`（customer / owner）・`approved_on`・`estimate_minutes` | 承認・完了には承認した人と日付（`APPROVED_WITHOUT_APPROVER`）、承認の行を Claude は記録しない（`APPROVAL_BY_CLAUDE`）。契約の範囲内かと修正回数に数えるかはオーナーの判断で、決まるまで unknown / null。Claude の行でこれを埋めるには根拠が要る（`CONTRACT_JUDGEMENT_WITHOUT_EVIDENCE`） |
| 作業時間 | `date`・`minutes`・**`kind`（誰の時間）×`purpose`（何のため）**・`stage`（S1〜S7・D1〜D10・OTHER）・`actor`・`basis`・`started_at` / `ended_at`・`ai_pool`・`ai_runs` | §4.3 |
| 経費 | `amount_jpy`・`category`・`paid_by`（second_root / customer）・`reimbursable`・`basis`・`receipt_ref`・`entered_by` | Claude が入れるのは領収書があるときだけ（`EXPENSE_WITHOUT_RECEIPT`）。お客様が払ったものは費用に入れないが、忘れないように記録する |
| 書類（見積・契約・請求・領収） | `kind`・**`status`**（not_started / drafted / sent / accepted / signed / rejected / void / paid）・`label`（着手金・残金など）・`amount_jpy_tax_included`・`entered_by`・`issued_on`・`due_on`・`related_doc_id`・`doc_ref` | **状態だけを持ち、条件は持たない**。条件の文面は `doc_ref` が指す非公開の書類にある。金額はオーナーだけ（`AMOUNT_NOT_OWNER_ENTERED`）。お客様の判断の記録（見積の accepted・契約の signed・請求の paid、契約は下書き not_started / drafted より先の状態全て）も Claude は記録しない（`CUSTOMER_APPROVAL_BY_CLAUDE`）。期日と名目（着手金など）も条件なので、Claude の行では `doc_ref` が要る（`CONTRACT_JUDGEMENT_WITHOUT_EVIDENCE`）。送付以降は発行日が要る |
| 入金 | `invoice_id`・`received_on`・`amount_jpy`・`method`・`confirmed_by`（owner だけ） | 請求書を指す（`PAYMENT_INVOICE_UNKNOWN`）。請求額を超えると注意。**段階を delivered（引き渡し）にするには、今の契約の金額ぶんの入金がその日までに要る**（`DELIVERED_BEFORE_PAYMENT`、オーナー決定 2026-12-29。後払いの例外は無い）。契約後の追加は、契約も請求も名目を「追加 X-0001」（仕様変更の行の ID）で始める。どちらの側にも数えず、元の契約を置き換えない。「追加」を含むのにこの形でない名目や、本体の請求の合計が契約額（減額した時は前の契約額）を超える時、入金のある請求の金額が空の時は、直すまで引き渡せない。無効・断られた請求への入金と、請求額を超えた分は数えない。**限界**: 名目に「追加」と書かない追加が残金と同じ額以下で、残金の請求も記録していないと、見分けられない。返金の欄は無いので、返金した案件は人が見る。先の日付の引き渡し（`DELIVERED_IN_FUTURE`）と、引き渡しの無い closed（`CLOSED_WITHOUT_DELIVERY`）も断る。前から delivered の案件はそのまま書ける。paid への段階は、入金の合計とは照らさない |
| 改善メモ | `area`・`observation`・`proposal`・`private_detail`（非公開）・`public_summary`（匿名）・`publishable` | 公開してよい行には匿名の要約が要り、名前・連絡先・URL・金額・住所が入っていると拒否（`LEARNING_NOT_ANONYMOUS`、§7） |

### 4.3 作業時間: 誰の時間 × 何のため

オーナーが挙げた 6 つ（オーナーの拘束・AI の処理・お客様待ち・初回の研究開発・再利用できる資産の開発・この案件の制作）は、**2 つの軸**になっている。6 つの並んだ箱にすると「オーナーが 1 時間デザインを審査した」が「オーナーの拘束」と「この案件の制作」の両方に入り、二重に数えてしまう。そこで 1 行に 2 つの列を持たせる。

| 種類 `kind`（誰の時間） ＼ 目的 `purpose`（何のため） | sales 営業 | case_production この案件の制作 | first_time_rnd 初回の研究開発 | reusable_asset 次も使う資産 | waiting 待ち |
|---|---|---|---|---|---|
| owner_bound オーナーの拘束 | ○ | ○ | ○ | ○ | — |
| ai_processing AI の処理（Claude・Codex・ChatGPT） | ○ | ○ | ○ | ○ | — |
| customer_wait お客様待ち（暦の時間、労働ではない） | — | — | — | — | ○ |

- 規則: お客様待ち ⇔ 目的は waiting（`WAIT_PURPOSE_MISMATCH`）、実行者と種類の一致（`ACTOR_KIND_MISMATCH`）、時計があれば分は時計を超えない（`MINUTES_EXCEED_CLOCK`）。
- **AI の時間の容量の費用**: 画像生成や Codex はサインインした CLI の利用枠で動き、現金は 0 円（unit-economics M4）でも枠を使う。AI の行には `ai_pool`（claude_subscription / chatgpt_subscription / api_metered / local / unknown）と `ai_runs`（実行の回数）を必須にし（`AI_POOL_MISSING`・`AI_RUNS_MISSING`）、集計は枠ごとの分と回数を出す。現金の費用は経費の表にだけ入る。
- 「オーナーが Claude の作業を見張る時間」はオーナーの拘束として別の行に入れる（AI の処理の行と時間が重なってよい。軸が違うので二重には数えない: オーナーの時間の合計には AI の行は入らない）。
- `stage` は unit-economics の工程番号（S1 調査、S2 文面、S3 送信、S5 デモ、S7 商談前のやり取り、D1〜D10 納品）。工程ごとの実測が §6 の表をそのまま置き換える。

### 4.4 書き込む人（actor）と、その限界

- 記録を書き換える全てのコマンド（new・terms・pool・add・stage・from-xlsx・import-new）は実行者を名乗る: `--by owner|claude`、または環境変数 `SR_LEDGER_ACTOR`。**既定は無い**（無ければ使い方の誤り）。両方あって食い違えば拒否。ただし Claude のセッションでは claude に固定（§4.5）。
- 記録した人の列（`recorded_by`・`entered_by`・入金の `confirmed_by`）は実行者から付く。CLI の key=value で書けば拒否（`RECORDER_FIELD_IS_SET_BY_ACTOR`）、ブックで別の人を書いた行は拒否（`RECORDER_OVERRIDE`）、空なら実行者が入る。
- 実行者が claude のときに拒否するもの: 確定のヒアリング（`CONFIRMED_BY_CLAUDE_ACTOR`）、仕様変更の承認（`APPROVAL_BY_CLAUDE_ACTOR`）、書類の金額（`AMOUNT_BY_CLAUDE_ACTOR`）、書類のお客様の承認（accepted / signed / paid、下書きより先の契約。`CUSTOMER_APPROVAL_BY_CLAUDE_ACTOR`）、入金（`PAYMENT_BY_CLAUDE_ACTOR`）、素材の確認（`VERIFIED_BY_CLAUDE_ACTOR`）、`--accept-edits`（`ACCEPT_EDITS_BY_CLAUDE_ACTOR`）、段階を contracted / paid / closed / lost / cancelled にすること（`STAGE_BY_CLAUDE_ACTOR`）、`private_terms` の変更（`TERMS_BY_CLAUDE_ACTOR`）、契約の判断を根拠なしに埋めること。
- オーナーが `--accept-edits` で既存の行を直すと、その行の記録者はオーナーになり、直す前の記録者は `imports[].edited[].recorder_was` に残る。Claude が書いた行の `files/`・`mail/`・`docs/`・`notes/` の根拠は、`cases/<id>/` の下に実在しなければならない（`EVIDENCE_FILE_MISSING`）。
- **限界**: これは正直な間違いを止める見張りで、不正を止める仕組みではない。CLI を動かせる者は誰でも `--by owner` と名乗れるし、JSON を直接書き換えることもできる。守っているのは「AI のセッションが、人が決めることをうっかり埋める」ことだけ。Claude のセッションでの扱いは §4.5（設定の変更なしに、Claude のセッションでは実行者が claude に固定される）。

### 4.5 実行者の限定的な自動判定と、オーナーだけの操作の端末での確認

オーナーの方針（2026-11-30）: Claude の操作をオーナーの操作と取り違えない。自己申告や環境変数は認証ではない。契約の金額・入金・お客様の承認は、引き続き人がはっきり確認する。今の隔離・権限・コマンドの承認の設定は変えない。

**何が変わるか（コードだけ。`lib/case-ledger/actor.ts`・`store.ts`・`scripts/case-ledger/cli.ts`）**

1. **Claude のセッションでは実行者が claude に固定される**。Claude Code は Bash ツールで動かすコマンドの環境に `CLAUDECODE=1`（と `CLAUDE_CODE_ENTRYPOINT`）を入れる。CLI はどちらかが空でなければ（`isClaudeSession`）実行者を claude にする。`--by` は要らない（`--by claude` は付けてもよい）。`--by owner` と `SR_LEDGER_ACTOR=owner` は `OWNER_CLAIM_FROM_CLAUDE_SESSION` で拒否（終了コード 1、何も書かない）。それ以外の場所（オーナーの端末）では、これまでどおり `--by` か `SR_LEDGER_ACTOR` が必須で既定は無い。
   - **安全側に倒れる**: オーナーのシェルの `SR_LEDGER_ACTOR=owner` が Claude のセッションに受け継がれても、Claude がオーナーになることはなく、Claude の書き込みが全部 `OWNER_CLAIM_FROM_CLAUDE_SESSION` で止まるだけ（Claude は書けなくなる）。そのときは Claude のセッションからその変数を外してもらう。
2. **実行者が owner の書き込みは、全て本物の端末が要る**（普通の行も含む）。端末の条件は `process.stdin.isTTY && process.stdout.isTTY`。満たさなければ `OWNER_CONFIRMATION_NEEDS_TTY` で拒否（何も書かない）。普通の行（作業時間・経費・未確定のヒアリング・`stage meeting` など）は、端末であれば**何も聞かない**。
3. **オーナーだけの操作は、端末での打ち直しが要る**。書き込みが次のどれかを含むとき、CLI は一覧を出し、オーナーに**案件ID と、出した金額をひとつずつ打ち直して**もらう（どちらも NFKC で揃えるので、全角の英数字・`,`・`円` は読める）。打ち直しが違えば `OWNER_CONFIRMATION_MISMATCH`、入力が終われば `OWNER_CONFIRMATION_ABORTED`。どれも**何も書かない**。
   - 金額（書類の `amount_jpy_tax_included`）、入金、契約（書類の kind=contract）、お客様の承認（見積の accepted・契約の signed・請求の paid・下書きより先の契約・お客様が決めた確定のヒアリング・承認 / 完了の仕様変更）
   - `--accept-edits`（実際に直す行があるとき）、`terms`（`private_terms` の変更）、段階を contracted / paid / closed / lost / cancelled にすること
   - `--accept-edits` で金額のある行を直すときは、`55,000 円 → 60,000 円` のように**直す前と後**を出し、後の金額を打ち直してもらう。直して金額やお客様の承認が消える行も、オーナーだけの操作として一覧に出す。
   - 取り込み（`from-xlsx`・`import-new`）では、足す行・直す行のうちオーナーだけのものと `--accept-edits` を 1 つの一覧にまとめて 1 回で確認する。`--dry-run` は書かないので確認しない（端末も要らない）。
   - **確認の前に検査する**: 書き込みが検査（`validateCase` と根拠のファイル）で拒否されるものなら、確認を聞く前に拒否する。打ち直した後で拒否されることはない（ロックと版の衝突だけは、確認の後に起こりうる）。
   - **最初の `private_terms`**（`new --private-terms` と雛形の案件シート）は打ち直しの対象にしない。語を足すことは公開の学びを厳しくするだけで、後から外す（緩める）のは `terms` で、オーナーだけ・打ち直しあり。Claude が案件を作るときに入れてもよい。
   - Claude の Bash には端末が無い。だから Claude は、環境変数を外しても（1 をすり抜けても）、端末を偽らない限りオーナーとして書けない。
4. **ライブラリでも確認は省けない**: store の書き込み（`createCase`・`ensurePool`・`addRow`・`setStage`・`setPrivateTerms`・`importCaseWorkbook`・`importNewCase`）は、実行者が owner なら確認の関数（`ownerGate`）が必須（型: 引数がまとまったものは `{ actor: "claude" } | { actor: "owner"; ownerGate }`、実行者を別の引数で渡す `setStage`・`setPrivateTerms` は多重定義で、実行者が "claude" のときだけ `ownerGate` を省ける。渡されなければ実行時にも `OWNER_GATE_REQUIRED` で拒否）。CLI は端末の確認（`makeOwnerGate`）を渡す。テストは「信頼した確認」（何も聞かずに通す関数）を明示して渡す。低い層の `saveCase` は対象外（上の関数だけが使う）。
5. claude の書き込みで人の決めることを拒否する見張り（§4.4）はそのまま。書類のお客様の承認（accepted / signed / paid、下書きより先の契約）も claude では拒否する（`CUSTOMER_APPROVAL_BY_CLAUDE_ACTOR`、検査でも `CUSTOMER_APPROVAL_BY_CLAUDE`）。
   - 検査の `CUSTOMER_APPROVAL_BY_CLAUDE` は、保存のたびに**記録の全体**を見る（足した行だけではない）。この規則より前に Claude が承認の状態の書類を書いていた案件は、その行を直すまで**誰の書き込みも保存できない**（読み・集計・`to-xlsx` はできる）。直し方: オーナーが Excel でその行の状態を直し（または金額などと合わせて正しく打ち直し）、自分の端末で `--accept-edits` を付けて取り込む。直した行の記録者はオーナーになる（§4.4）。

**これは認証ではない（正直な限界）**: 1 も 2 も、わざとすり抜けるプロセスは偽れる。環境変数は外せるし、`script` などで疑似端末を作れば確認に答えられる。JSON を直接書き換えることもできる。上げているのは「うっかり」と「手軽な取り違え」の壁で、**本当の守りは引き続きオーナーが見ること**（取り込みの結果・`aggregate`・`imports[]` の記録）。

**オーナーの作業への影響**
- オーナーとしての書き込みは、全て自分の端末で行う（普通の行は何も聞かれない）。大事な項目（金額・入金・契約・お客様の承認・`--accept-edits`・`terms`・契約以降の段階）では、1 回の確認（案件ID と金額の打ち直し）が増える。
- Excel で金額・入金・契約・お客様の承認（見積の accepted・契約の signed・請求の paid・確定のヒアリングなど）の行を足した、または既存の行を直したブックは、**オーナーが自分の端末で取り込む**（Claude には取り込めない。Claude の取り込みは `*_BY_CLAUDE_ACTOR` で止まり、`--by owner` は 1 で止まる）。普通の行だけのブックは、これまでどおり Claude が（claude として）取り込める。同じブックの 2 回目の取り込みは、取り込み済みの行を飛ばして何も書かないので、Claude が実行できる。
- 置き場が別の Linux ユーザー（`sr-designgen`）の 0700 のときは、オーナーは自分の WSL の端末から `sudo -u sr-designgen -H bash -lc '…'` で CLI を動かす（sudo は端末をそのまま渡すので確認ができる。`sudo` は環境を消すので `--by owner` を明示する）。

**なぜ設定を変えなくてよいか**: 判定に使うのは、Claude Code が自分の Bash の環境に**すでに入れている**変数と、端末の有無だけ。どちらも Claude のセッションの側で今すでにそうなっている。権限・フック・コマンドの承認・`SR_LEDGER_ACTOR` の設定・置き場の権限のどれにも触らず、CLI の判定を足しただけ。外したくなれば、コードを戻せば元どおりになる。

### 4.6 金額を、前の書類から取る（`amount-from.ts`）

同じ金額を見積・契約・請求・入金で打ち直さないための書き方。`add` の時だけ使える（Excel では数字を書く）。

| 書く所 | 書き方 | 入る金額 |
|---|---|---|
| 書類の `amount_jpy_tax_included` | `same:D-0001` | その書類と同じ（契約←見積、請求←見積・契約、領収←請求） |
| 同上（請求だけ） | `half:D-0002` | 今の契約の半分。割り切れない 1 円は残りへ |
| 同上（請求だけ） | `rest:D-0002` | 今の契約から、もう請求した分を引いた残り |
| 入金の `amount_jpy` | `unpaid` | `invoice_id` の請求の、まだ入金の無い分 |

- **ふつうの流れだけに使う**。契約を変えた時の新しい契約は、Excel に数字で書く（`related_doc_id` に置き換える契約）。
- `related_doc_id` は、空なら元の書類が入る。別の書類を書けば拒否。
- 名目は、本体なら空・着手金・残金・中間金・全額、追加なら「追加 X-0001」だけ。送った書類に 1 つでもほかの言い方（オプション・改訂・変更契約など）があれば、何のための書類か決められないので拒否。
- **限界**: 名目を空にし、`related_doc_id` に本体の契約を書いた追加の請求は、本体の請求と見分けられない（`related_doc_id` も空なら `rest:` は拒否）。追加には必ず「追加 X-0001」と書く。
- **確認は変わらない**: 出てきた金額は普通の金額で、オーナーは端末で案件IDと金額を打ち直す。claude では拒否（§4.4・§4.5）。入金は、銀行の記録と見比べてから打ち直す。
- 迷う時は決めずに拒否する（`AMOUNT_FROM_REFUSED`）:
  - 元の書類: 無効・断られた・金額が空・下書き。より新しい見積を送っている。契約が署名済みでない、変更で置き換わっている、今の契約が 1 つでない。
  - 請求: 本体は今の契約からだけ（見積からは取らない）。もう請求がある時の `same:`・`half:`（出し直すなら、先に前の請求を無効にする）。同じ側の請求に、無効なのに入金がある時と、請求額を超えた入金がある時。
  - 追加: 名目が元と同じ時だけ、全額（`same:`）で 1 回。契約があれば契約から、無ければ承認済みの見積から。
  - 入金と領収: 送った請求だけ。今の契約（契約の無い追加は、承認済みの新しい見積）が無い時と、請求の合計がそれを超える時（減額の後）は拒否。領収は、全額が入金済みの時に 1 枚だけ。どの請求の領収か書いていない領収が同じ側にあれば拒否。
- 見積の金額は、いつもオーナーが数字で書く（Excel）。

## 5. Excel との往復（`workbook.ts`・`xlsx.ts`）

ブックのシート: 説明・案件・ヒアリング・素材・仕様変更・作業時間・経費・書類・入金・改善メモ・集計・`_meta`（隠し）。

- 見出しは `日本語の名前 [機械の名前]`（例 `分 [minutes]`）。取り込みは角括弧の中で列を決めるので、列の並べ替えや幅の変更は構わない。
- 選択肢の列（種類・目的・状態など）と真偽の列には Excel のドロップダウンを付ける。日付と文字の列は「文字列」の書式にして、`2026-12-03` や `0012` が勝手に変わらないようにする（Excel のシリアル値や `2026/12/3`・`1,650円`・`はい / いいえ` も取り込みで読める）。
- 1 行目は固定、見出しは太字。
- 取り込み（`from-xlsx`）の規則:
  - 行IDが空の行 = 新規。次の行IDを付けて追記。記録した人・入力した人は取り込みの実行者（§4.4）。
  - `_meta` には、ブックを作った時の版・表ごとの最大の行ID・1 回限りの印（token）が入る。
  - 行IDのある行は JSON と同じでなければならない（違えば `EDITED_EXISTING_ROW`。オーナーが `--accept-edits` を付けると、ブックが古くない場合だけ反映）。
  - ブックを作った時にあった行（最大の行ID以下）が消えていたら拒否（`ROW_REMOVED_IN_WORKBOOK`）。**ブックを作った後に CLI で足された行は「消えた」と見なさない**。ブックが古くても（版が違っても）、既存の行が JSON と同じなら新しい行は受け付ける。既存の行が JSON と違い、しかもブックが古いときだけ `STALE_WORKBOOK`。
  - 知らない行ID・ブックを作った後の行ID（`UNKNOWN_ROW_ID`）、別の案件のブック（`WORKBOOK_CASE_MISMATCH`）、知らない列（`UNKNOWN_COLUMN`）、1904 年基準の日付のブック（`XLSX_DATE1904_UNSUPPORTED`）、20 MB を超えるファイルも拒否。
  - 全部の問題をまとめて返し、**1 つでもあれば何も書かない**。変更が無ければ何も書かない。通れば JSON を検査して書き、印を `imports` に残し、ブックを作り直す。`--dry-run` で書かずに確かめられる。
  - **取り込みの前に Excel でブックを閉じる**（開いたままだと、取り込みで作り直された `case.xlsx` を Excel の保存が上書きすることがある）。
  - 同じブックを取り込み直してもよい: 取り込みごとに足した行IDを `imports[].added` に残し、同じ印のブックの行IDが空の行は、前に足した行と**内容で**照らし合わせる（1 行は 1 回だけ対応させる。並び順は問わないので、上に行を挿入しても並べ替えても構わない）。対応した行は飛ばし、残りだけを足す。だから「取り込む → 同じブックに行を足す → また取り込む」で、新しい行は一度だけ入る。
  - 内容がまったく同じ行は区別できないので、同じブックの中では「取り込み済みの 1 行」として数える。2 行ある同じ内容の行の片方を消し、同じ内容の行を新しく打ち直すと、その行は取り込み済みとして飛ばされる（足したいときは、どこか 1 か所でも内容を変える）。
  - 拒否するのは本当に食い違うときだけ: 前に取り込んだ行に対応する行がブックに無い（書き換えた・消した、`REIMPORTED_ROWS_MISSING`）など。拒否のメッセージは、取り込まなかったシートの行番号（`NOT_IMPORTED@シート:行`）と次の手順（Excel を閉じる → `to-xlsx` → 新しい `case.xlsx` に、挙げられた行を貼り付けて取り込み直す）を示す。
  - 同じシートで「前に取り込んだ行が見当たらない」と「新しい行」が同時に出たときは、見当たらない行 1 つにつき新しい行を**多くても 1 つ**、違う列が少ない組から順に対にする（違う列が **2 つ以下**の組だけ）。対になった新しい行だけを `NOT_IMPORTED_POSSIBLE_EDIT`（「E-0001 の書き換えかもしれない」）と示し、それ以外の新しい行は `NOT_IMPORTED` のまま。
  - 次の手順は、書き換えの候補には「Excel を閉じる → `to-xlsx` → 新しい `case.xlsx` で行IDの付いたその行を直し、オーナーが `--accept-edits` で取り込む」、`NOT_IMPORTED` には「新しい行として貼り付けて取り込み直す」。両方があれば両方を示す。
  - ブックを作った後に足された行と同じ内容の新しい行には注意を出す（`POSSIBLE_DUPLICATE_ROW`、取り込みは止めない）。
  - JSON の保存の後にブックの作り直しだけが失敗したら、「保存済み・ブックは作り直していない」と出して終了コード 3（拒否ではない）。`to-xlsx` をもう一度実行する。
- 案件・集計のシートは取り込まない（案件の見出しの変更は CLI。集計は毎回作り直す）。
- 空の雛形（`templates/case-ledger-template.xlsx`）に案件シートと行を書いて `import-new` すると、新しい案件になる（雛形の `_meta` の案件IDが空であることを確かめる）。同じファイルからは一度だけ（ファイルの SHA-256 を `links.source_sha256` に残し、二度目は `IMPORT_NEW_REPEATED`）。

## 6. 集計の定義（`aggregate.ts`）

| 値 | 定義 |
|---|---|
| 時間 | 種類 × 目的 の分の表、工程ごとの分。実測と見積の分（お客様待ちは除く）と `basis`（measured / estimated / mixed / none）、オーナーの時間だけの根拠（`owner_time_basis`） |
| オーナーの時間 | 案件分 = 営業 + この案件の制作。研究開発込み = 案件分 + 初回の研究開発 + 再利用できる資産 |
| AI | 時間・実行回数・利用枠ごとの分と回数。現金の費用は常に 0（現金は経費の表） |
| 費用 | Second Root が払った経費（実測と見積を分ける）。お客様が払ったものは別に表示 |
| 売上 | **入金の合計（実測）**。契約額（署名済みの契約の金額。後の署名済みの契約が `related_doc_id` で指す契約は、変更契約で置き換えられたものとして数えない。名目が「追加 X-0001」の契約は、本体を置き換えずに足し、追加どうしだけ置き換える）と請求額（下書き・無効・断られた請求は除く）は別に表示。入金が無ければ「不明」 |
| 利益 | 入金 −（課税事業者なら、入金に含まれる消費税 = 入金 × 10/110 の切り捨て、`output_tax_in_revenue_jpy`）− 費用。**固定費の前**。課税事業者のときも費用は税込のままで、仕入税額控除は入れない（注意 `COSTS_TAX_INCLUDED_NO_INPUT_CREDIT`）。**これは納める消費税の額ではない**（それはオーナー・税理士が計算する）。消費税の扱いが unknown なら税込のままで計算して注意を出す |
| 時間あたり | 利益 ÷ オーナーの時間（案件分 / 研究開発込み の 2 つ）。AI の時間とお客様待ちは割る数に入れない |
| その他 | 使った修正回数（承認・完了で修正に数えるもの）、ヒアリングの確定 / 提案 / 未確定 の数（置き換えられた行は除く）、素材の状態と権利の未確認の数 |
| 全案件 | 足せる数だけ足し、時間あたりは合計から計算し直す（平均しない）。案件分の時間あたりは入金のある案件だけ。**研究開発込みの時間あたり** = （Σ 入金 − Σ 入金に含まれる消費税 − Σ **全ての**費用）÷ Σ **全ての**オーナーの時間。対象は**終わった案件**（paid・closed・lost・cancelled。失注・取り消し・未入金のまま閉じた案件の費用と時間を含む）と**全ての営業プール**。まだ動いている案件は、お金も時間も途中なので入れず、その数を `open_cases_excluded` で出す（`all_in.basis = finished_cases_and_pools`）。終わった案件が無ければ null |

検査の注意（validate）: `OPEN_CASE_STALE`（動いている案件で 60 日を超えて段階の変化なし）・`PRIVATE_TERMS_EMPTY`（架空の案件）ほか。

集計の注意（warnings）: `HOURS_INCLUDE_ESTIMATES`・`COST_INCLUDES_ESTIMATES`・`TAX_TREATMENT_UNKNOWN`・`COSTS_TAX_INCLUDED_NO_INPUT_CREDIT`・`REVENUE_NOT_RECEIVED`・`AI_POOL_UNKNOWN`。数字には必ず根拠の種類が付く。

## 7. 匿名化した学び（`learnings.ts`）

- 公開してよいのは改善メモの `public_summary` だけ（`publishable: true`）。出力は 匿名ラベル・業種・分野・**月まで**の日付・要約。
- 検査: URL・メールアドレス・電話番号・金額（円・万円・￥）・Instagram のハンドル・実案件ID・住所（〒・郵便番号・都道府県〜市区町村）・**案件名の全体と `private_terms` の各語**が入っていれば拒否。照合は全角・半角と大文字・小文字と空白を揃えた上での部分一致。案件名の一部は単独では照合しない（「こむぎ堂 ホームページ制作 (架空)」の「ホームページ」で普通のメモが止まらないように）。店名だけ・人名・地名など、単独で案件が分かる語は `private_terms` に入れる。公開しないメモの要約に当たったときは注意だけで、書き込みは止めない（`SUMMARY_NOT_ANONYMOUS`）。これは見張りで証明ではない（固有の言い回しは拾えないことがある）。Issue に貼る前にオーナーが読む。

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

全ての書き込みは 実行者の確認 → 検査 → 版の確認 → ロック → 一時ファイル → rename。終了コード 0 成功・1 拒否（何も書いていない）・2 使い方の誤り・3 保存済みだがブックを作り直していない。

- ロック: `cases/<id>/case.json.lock`（中に pid と時刻）。既にあるときだけ `CASE_LOCKED` で、メッセージにロックのパスと持ち主が出る。台帳の処理が落ちて残ったときは、`ps -p <pid>` でその pid が動いていないことを確かめてから、そのロックファイルを手で消す。
- CSV: Excel が数式として実行しないよう、`=`・`+`・`-`・`@` で始まる文字のセルは先頭に `'` を付けて書き出す（機械が読むときはこの `'` を外す）。
- `to-xlsx --out` の書き出し先も、置き場と同じく git の作業ツリー・`~/sr-runs` の下は拒否する。

## 9. 営業・制作・満足・利益への効き

| 対象 | 何が効くか |
|---|---|
| 営業 | 営業台帳の ID か非公開 CSV の行で案件を始められ、営業の時間（S1〜S7）が案件ごとに残る。60 接触で 1 件の場合の営業の時間の重さ（unit-economics §3.2）を実測で確かめられる |
| 制作 | 素材の依頼 → 受領 → 確認と権利・同意が 1 行で見え、権利の未確認の素材を使う事故を防ぐ。お客様待ちが別の軸で数えられるので、納期の遅れが「誰の時間」によるかが分かる |
| 顧客満足 | お客様の言葉（確定）・制作側の提案・未確定 が混ざらない。仕様変更と承認の履歴、修正回数の消化が残るので「言った・言わない」と範囲外の作業の持ち出しを防ぐ |
| 利益 | 入金・費用・オーナーの時間から 1 件の利益と時間あたりを実測で出し、初回の研究開発と再利用できる資産の時間を分ける（2 件目以降が速くなる分が見える）。AI の利用枠の使用も残る。12/30 の A/B/C/D 判定に「1 件の時間あたりの手元の額」を添えられる |

## 10. 分かっている限界

- 書き込みは 一時ファイル → fsync → rename → ディレクトリの fsync。Windows のドライブ（`/mnt/c` など）ではディレクトリの fsync ができないことがあり、そのときはファイルの fsync だけになる。
- xlsx の読み取りは正規表現で XML を切り出す。どれも最短一致で入れ子を持たないので、最悪でもおおむね入力の長さに比例する時間で済む見込みだが、解析の上限は ZIP の上限（展開後 30 MB・500 エントリ、入力ファイル 20 MB）で抑えているだけで、計測はしていない。
- 1 案件の取り込みの記録（`imports`）は 2000 件まで。超えるとその案件はブックから取り込めなくなる（CLI の `add` は使える）。1 件の案件でそこまで取り込む運用は想定していない。
- 実行者（§4.4）は自己申告で、不正は止められない。Claude のセッションの判定と端末での確認（§4.5）は壁を上げるが、認証ではない（環境変数は外せ、疑似端末は作れる）。

## 11. まだ確かめていないこと・次の段

- **本物の Excel で開いた確認をしていない**。生成したブックは ZIP の整合性と全 XML の整形式を python の標準ライブラリで確かめ、自前の読み取りで往復を試験したが、Windows の Excel・Mac の Numbers・LibreOffice・Google スプレッドシートで開く・保存する・取り込む の確認は未実施（この環境に表計算のアプリが無い）。最初にオーナーの Excel で雛形を開き、1 行足して保存したファイルを取り込む試験が要る。
- Windows から `\\wsl.localhost\<distro>\home\...\second-root-business\` のブックを Excel で直接開いて保存できるか、開いている間に取り込みがブックを作り直すときのロックの挙動は未確認。うまくいかなければ「ブックを Windows 側に書き出す → 保存 → 取り込み」の 2 段にする。
- 依存を足さなかったので、xlsx の読み取りは最小限（数式は計算しない、書式は読まない、zip64・暗号化・1904 年基準の日付は拒否）。より広い互換が要るなら exceljs などの追加をリードに相談する（`package.json` は未変更）。
- 営業台帳から案件を指す列（`sales_outreaches.case_id` など）は本番 DB の migration になるので作っていない。必要になったら別の承認で。
- 改善メモの匿名化の検査は見張りで、固有の言い回し（商品名・地名の一部など）は拾えないことがある。
- 固定費（定額の契約）を 1 件に配る計算は入れていない（unit-economics §3.1 の F が repo に記録が無い）。
- 実案件の記録はまだ 0 件。置き場 `~/second-root-business/` に空の雛形だけを作った。
