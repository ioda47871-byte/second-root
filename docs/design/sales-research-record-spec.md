# 営業研究の記録（sales research record）の仕様 — Track B 段階 1

- 位置づけ: Issue #422 の段階 1（`docs/design/sales-targeting-cross-trade.md` §8 の 1-1）を、オーナーの承認（2026-11-30、Track B Stage 1）で実装したもの。**営業対象の仮説（どんな事業者に・何を根拠に・どの方法で提案すると返信・商談・成約に至るか）を、実測で確かめるための非公開の記録**。
- 承認の範囲: 非公開の置き場の記録の形・CLI・架空のデータ・テスト・feature ブランチへの push。
- **承認されていないもの（この仕組みは一切しない）**: 本番 DB の変更、本番の営業対象の切り替え、実際の送信・連絡、`sales_prospects` への書き込み。この記録は「オーナーがしたこと・見たこと」を残すだけで、何も送らない。
- 実装: `lib/sales-research/`（schema・columns・check・evaluate・actor・summary・workbook・store・ledger-bridge）、CLI `scripts/sales-research/cli.ts`、テスト `tests/unit/sales-research/`（架空の 3 候補 `F-auto-1`・`F-ext-1`・`F-proc-1`、URL はすべて `example.com`）。
- 案件台帳（`docs/design/case-ledger-spec.md`）の置き場の見張り・原子的な書き込み・ロック・実行者の規則・xlsx の読み書き・列の自動生成を**そのまま再利用**した（`lib/case-ledger/store.ts` の `assertRootAllowed`・`atomicWrite`・`withLock`・`ensureDir`・`csvCell`、`columns.ts` の `describeColumn`・`coerce`、`xlsx.ts`、`actor.ts` の `resolveActor`）。
- 実在の事業者の名前・URL・記録は、この文書にも repo にも書かない。

## 0. 結論

1. **正本は JSON 1 ファイル**（`~/second-root-business/sales-research/sales-research.json`、0700 / 0600）。Excel は JSON から作る「見る用＋新しい行を足す用」、CSV は一方向の書き出し。案件台帳と同じ型。
2. 記録するのは、オーナーが挙げた 12 項目（§2）と、比較の群（`assignComparisonArm`）・評価器の判定と点と保留の理由のスナップショット・**連絡の前に手で行った DNC／除外リスト／重複の照合の日付**。
3. **事実と仮説を分ける**: 根拠（`evidence`）は「公開頁で確かめた事実（URL・確認日つき、採点する）」と「紹介者の話・オーナーの直接確認（採点しない文脈）」だけ。仮説は別の表。収入・利益・支払い能力・IT の得意不得意・意欲・忙しさの推測は、評価器の拒否の検査（`isForbiddenInference`、今回 export し、支払い能力と IT リテラシーの語を足した）で書き込みの前に拒否する。
4. **接触の結果はオーナーだけ**が入れる（`recorded_by` がスキーマで `"owner"` 固定＋実行者が claude なら `CONTACT_BY_CLAUDE_ACTOR`）。DNC の照合・案件との紐づけ・判断（群の変更・除外）・商談での仮説の解決も同じ。案件台帳の PR #429 と同じ層を重ねる: Claude Code のセッションでは実行者は claude に固定され、owner を名乗ると拒否（`OWNER_CLAIM_FROM_CLAUDE_SESSION`）。**オーナーの書き込みは毎回オーナーのゲートを通る**（store の `ownerGate`、ActorOpts と同じ型。CLI は端末での確認 `makeOwnerGate`: 端末が無ければ `OWNER_CONFIRMATION_NEEDS_TTY`、オーナーだけの行は一覧にして `sales-research` を打ち直させる）。ゲートは検査の後・書き込みの前に呼ばれ、ゲートの無いオーナーの書き込みは `OWNER_GATE_REQUIRED`。単体テストだけが信頼したゲートを注入する。
5. **営業の時間は二重に打たない**: 案件になる前の営業の時間と費用の正本は**この記録**。案件台帳の側は、集計のときにメモリの上で導出する（候補が案件に紐づいていればその案件、なければその月の営業プール `CASE-POOL-YYYYMM`）。case.json には何も写さない。**境目は min(紐づけた日, 案件の開始日)** で、その日を含めて以後の時間は案件台帳が正本、この記録は受け付けない（`EFFORT_AFTER_CASE_LINK`）。案件の開始日より後の日付での紐づけは拒否（`LINK_AFTER_CASE_OPENED`）。

## 1. 正本と置き場

```
~/second-root-business/sales-research/     0700（SR_SALES_RESEARCH_ROOT か --root で変更可。$HOME・git の作業ツリー・~/sr-runs の下は拒否）
  sales-research.json                      0600  正本（1 研究 = 1 ファイル。研究ごとの salt を持つ）
  sales-research.xlsx                      0600  生成したブック
  files/ mail/ notes/                      0700  非公開の根拠（領収書・画面の控え）。*_ref はここからの相対パス
  exports/research-*.csv                   0600  生成（UTF-8 BOM・CRLF・数式に見える文字は ' を付ける）
```

置き場が案件台帳の置き場（`~/second-root-business/`）の中にあるのは、案件台帳の集計が `<台帳の置き場>/sales-research/` を自動で読むため（§5）。既定の置き場は両方の CLI で同じ規則（`defaultResearchRoot`）: `SR_SALES_RESEARCH_ROOT`、なければ `<台帳の置き場（--root、なければ SR_BUSINESS_ROOT、なければ ~/second-root-business）>/sales-research`。

## 2. 記録する項目（オーナーの一覧との対応）

| オーナーの項目 | 表・列 |
|---|---|
| 候補をどう見つけたか | `candidates.origin`（discovery / manual / referral）＋`found_how`（検索語・紹介の経路など、推測なし） |
| 業種 | `candidates.trade`（評価器の `TRADES`）＋`sub_trade` |
| 公開情報の根拠（URL つき） | `evidence`（`provenance=public_source`・`source_type`・`url`・`observed_on`）。種類は評価器の事実の型＋提案した信号 `sig_*`（§4） |
| Web の課題 | `evidence.kind=site_problem`（評価器の `SITE_PROBLEMS`） |
| 提案の理由 | `candidates.proposal_reason`（観察できる事実で書く。推測は拒否） |
| 確定した事実と仮説の区別 | `evidence`（公開の事実／採点しない文脈）と `hypotheses`（`open`、商談で `confirmed_at_meeting`／`refuted` の行をオーナーが足す） |
| 営業の準備の時間 | `effort`（activity = research・fact_check・comparison_material・message） |
| デモの制作の時間 | `effort`（activity = demo、stage = S5） |
| 営業の方法 | `candidates.planned_method`（予定）、`contacts.method`（送った方法） |
| 返信・商談・契約の結果 | `contacts.event`（sent・reply・meeting・proposal・won） |
| 失注・返信なしの記録 | `contacts.event`（lost・no_reply・opt_out）＋`reason`（店側の言葉だけ、`reason_kind=shop_words`） |
| 営業の費用 | `costs`（交通・印刷・郵送・広告・ソフト・外注・その他） |
| 比較の群 | `candidates.comparison_arm`（store が `assignComparisonArm(候補ID, 研究の salt)` で付ける。手で書くと `ARM_IS_ASSIGNED`）。変更はオーナーの `decisions.kind=arm_override` と理由 |
| 評価器の判定のスナップショット | `evaluations`（判定・点・基準ごとの点・保留の理由・除外の理由・確かめる事実・今の本番の入口が受けるか・入力の SHA-256。CLI `evaluate` だけが書く） |
| 連絡の前の手の照合 | `dnc_checks`（照合日・営業不要／除外リスト／既存の候補の 3 つを見たか・照合した鍵・結果 clear / hit。オーナーだけ） |
| 案件への紐づけ | `case_links`（候補 → `CASE-YYYYMM-NNN`、1 対 1、案件の開始日 `case_opened_on` つき、オーナーだけ） |

## 3. 守ること（`check.ts`・`actor.ts`）

| 規則 | コード |
|---|---|
| 推測の拒否: 推測そのものの欄（仮説の本文・提案の理由・判断の理由）は**拒否**。観察の欄（見つけ方・細かい業種・根拠のメモと値・時間と費用と照合のメモ）は同じ語があっても正直な観察のことがある（求人の文面・メニュー）ので**注意**に留め、人が読む | `HYPOTHESIS_FORBIDDEN_INFERENCE`・`TEXT_FORBIDDEN_INFERENCE`（拒否）、`TEXT_POSSIBLE_INFERENCE`（注意）。仮説は連絡先・URL も拒否（`HYPOTHESIS_REFUSED`、既存の `checkInsight`）。語の照合は普通の語を避けるように絞った（稼働・面倒見・affordable・苦手な方・お忙しい方・予算あり・カードで払える・パソコン教室 は通る） |
| 断られた理由は店側の言葉だけ | `REASON_KIND_MISMATCH`（理由があれば `reason_kind=shop_words`）。オーナーが聞いた言葉なので、推測の検査はかけない |
| 公開の事実には URL と出典の種類、文脈には付けない | `PUBLIC_FACT_WITHOUT_SOURCE`・`NON_PUBLIC_WITH_SOURCE`・`EVIDENCE_VALUE_INVALID` |
| 送信の前に、3 つを照合した clear の行（送信の日から 30 日以内） | `CONTACT_BEFORE_DNC_CHECK`・`CONTACT_AFTER_DNC_HIT`・`DNC_CHECK_INCOMPLETE`・30 日より古ければ `DNC_CHECK_OLD`（いずれも拒否）。最後の照合の日に hit と clear が両方あれば hit（行の順に依らない） |
| 除外・配信停止の後は送らない | `CONTACT_TO_EXCLUDED`（オーナーの除外の判断か、評価が exclude）・`CONTACT_AFTER_OPT_OUT`、配信停止には「管理画面の DNC に手で入れる」注意 `OPT_OUT_ADD_TO_DNC` |
| 送信の後の結果だけ | `CONTACT_WITHOUT_SENT`・`METHOD_MISSING`・`REPLY_KIND_MISMATCH` |
| 紹介・手動の候補への送信 | 注意 `CONTACT_OUTSIDE_CURRENT_CHANNEL_RULES`（設計 §4: 今のチャネル規則の外での連絡はオーナーの個別承認が要る。記録は止めないが毎回示す） |
| 保留・未評価での送信 | 注意 `CONTACT_ON_HOLD_VERDICT`・`CONTACT_WITHOUT_EVALUATION` |
| 実行者 | 書き込みは `--by owner|claude` か `SR_LEDGER_ACTOR`（既定なし）。記録者の列は実行者から付く（`RECORDER_FIELD_IS_SET_BY_ACTOR`・`RECORDER_OVERRIDE`）。claude では `CONTACT_BY_CLAUDE_ACTOR`・`DNC_CHECK_BY_CLAUDE_ACTOR`・`CASE_LINK_BY_CLAUDE_ACTOR`・`DECISION_BY_CLAUDE_ACTOR`・`RESOLUTION_BY_CLAUDE_ACTOR`。評価を手で書くと `EVALUATION_IS_COMPUTED`。Claude の費用は領収書が置き場に実在すること（`COST_WITHOUT_RECEIPT`・`EVIDENCE_FILE_MISSING`） |
| AI の時間 | 利用枠と実行回数（`AI_POOL_MISSING`・`AI_RUNS_MISSING`）、デモ ⇔ S5（`EFFORT_STAGE_MISMATCH`） |
| 公開用の仮名 | 重複・Issue に見える番号・作業名と重なるものは拒否（`PSEUDONYM_DUPLICATE`・`PSEUDONYM_IDENTIFYING`） |
| 架空の記録 | URL は example のドメインだけ（`FICTIONAL_URL_NOT_EXAMPLE`）、案件 ID は `CASEF-`（`FICTIONAL_MISMATCH`）。repo の記録は全部架空であることをテストが確かめる |

限界は案件台帳と同じ（§4.4）: 実行者は自己申告で、正直な間違いを止める見張り。推測の検査はキーワードのベストエフォートで、言い換えを全部は捕まえない。人が読む。

## 4. Excel との往復と CSV

- 案件台帳と同じ規則（`case-ledger-spec.md` §5）: 行IDの無い行 = 新規、行IDのある行は JSON と同じでなければ `EDITED_EXISTING_ROW`、消えた行は `ROW_REMOVED_IN_WORKBOOK`、全部の問題をまとめて返して 1 つでもあれば何も書かない。同じブックの取り込み直しは内容で照らし合わせ、新しい行だけを 1 回入れる。
- 便利のため、新しい行の `candidate_id` には候補の**公開用の仮名**を書いてよい（同じ取り込みで足した候補も可）。取り込みで ID に置き換わる。
- 評価（自動）と集計（自動）のシートは取り込まない。今回は「既存の行を直す」取り込み（台帳の `--accept-edits`）は作っていない。直すときは新しい行（仮説の解決・オーナーの判断）を足す。

## 5. 営業の時間の正本と、案件台帳の営業プール（二重入力をしない）

| 時期 | 正本 | 案件台帳の側 |
|---|---|---|
| 候補の間（min(紐づけた日, 案件の開始日) より前） | **この記録**の `effort`・`costs` | 集計のとき、`lib/sales-research/ledger-bridge.ts` の `withResearchSales` がメモリの上で足す。紐づいた候補 → その案件の `purpose=sales` の時間・経費。紐づいていない候補 → その日の月の `CASE-POOL-YYYYMM`（台帳に無ければメモリの上で作る）。**case.json には書かない** |
| その日以後（その日を含む） | 案件台帳 | この記録はその候補の時間・費用を拒否（`EFFORT_AFTER_CASE_LINK`・`COST_AFTER_CASE_LINK`） |

- 案件台帳の CLI `aggregate` は、`<台帳の置き場>/sales-research/sales-research.json`（または `SR_SALES_RESEARCH_ROOT`）があれば自動で含め、出力の `sales_research` に導出した行数と作ったプールを出す。`--no-research` で台帳のファイルだけの集計。含めなかったときは毎回 stderr に note を出す。
- 紐づけた案件のファイルが台帳に無いとき（まだ作っていない・別の置き場）は、その時間を月の営業プールに数え、`LINKED_CASE_NOT_IN_LEDGER` を出す（落とさない）。
- 何も写さないので、紐づけの後から「プールの時間を案件に移す」作業も要らない（紐づけた時点で、それまでの時間は導出の先が案件に変わる）。
- 台帳の営業プールに手で入れる行は、**登録した候補に結びつかない営業の作業**（全般の調べものなど）だけ。二重入力の疑いは示すだけで合算はしない: 導出の印のメモがある台帳の行（`LEDGER_ROW_COPIES_RESEARCH`）、紐づいた案件で境目の日以前の日付の営業の行（`LEDGER_SALES_ROW_BEFORE_LINK`）、紐づいていない候補の研究の時間と同じ日・同じ分のプールの行（`LEDGER_POOL_ROW_MATCHES_RESEARCH`）、紐づけの記録と台帳の案件の開始日の食い違い（`LINK_CASE_OPENED_MISMATCH`）。
- 架空の記録は架空の台帳の ID にだけ、実データは実データの ID にだけ流れる。
- 案件を作るときは、台帳の `new --csv-ref sr-research:C-0001` で逆向きの印を付けておく（`link` が食い違いを注意する）。

## 6. CLI（`scripts/sales-research/cli.ts`）

```
npx tsx scripts/sales-research/cli.ts init --started 2026-12-01 --by owner [--salt S]
npx tsx scripts/sales-research/cli.ts add candidate --by claude registered_on=2026-12-02 label=… pseudonym=P2612-a trade=automotive origin=discovery found_how=… proposal_reason=…
npx tsx scripts/sales-research/cli.ts add fact --by claude candidate_id=P2612-a kind=site_problem value=stale_information provenance=public_source source_type=official_site url=https://… observed_on=2026-12-02
npx tsx scripts/sales-research/cli.ts add dnc --by owner candidate_id=C-0001 checked_on=2026-12-03 dnc_list=true exclusion_list=true existing_prospects=true keys_checked="name;address;domain" result=clear
npx tsx scripts/sales-research/cli.ts evaluate --on 2026-12-03 --by claude [--candidate C-0001]
npx tsx scripts/sales-research/cli.ts add time --by owner candidate_id=C-0001 date=2026-12-03 minutes=25 kind=owner_bound activity=research stage=S1 actor=owner basis=measured
npx tsx scripts/sales-research/cli.ts add contact --by owner candidate_id=C-0001 date=2026-12-04 event=sent method=email
npx tsx scripts/sales-research/cli.ts link --by owner --candidate C-0001 --case CASE-202612-001 --on 2026-12-12   # 案件の開始日をこの記録に写す。--on は開始日以前
npx tsx scripts/sales-research/cli.ts validate | summary [--public] [--json] | to-xlsx | from-xlsx --in FILE [--dry-run] | export-csv
```

終了コード: 0 成功・1 拒否（何も書いていない。オーナーの確認の失敗を含む）・2 使い方の誤り（実行者が無い・Claude のセッションで owner を名乗った）・3 保存済みだがブックを作り直していない。オーナーの書き込みはオーナー自身の端末で実行する（Claude のセッションからはできない）。

## 7. 集計（`summary.ts`）

- 候補ごと: 準備・デモ・接触の分、オーナー・AI の分と回数、費用、送信・返信・好意的な返信・商談・成約・失注・返信なし・配信停止、紐づいた案件、公開の事実として記録した信号。
- まとめ: 全体・群別（**評価が priority / consider の候補だけ**、設計 §6）・業種別・経路別・判定別・信号別（その信号あり／なし）。率は合計から計算し直す。「オーナーの分 / 接触」「/ 商談」「/ 成約」は、接触しなかった候補の準備の時間も分子に入れる（1 件の成果の本当の重さ）。
- 接触した候補が 10 件未満の群は `enough_for_decision: false`（傾向の記録で、採否を決めない）。
- `--public` は群の数字だけ（候補の行・仮名・作業名・URL を出さない）。公開の Issue に貼る前にオーナーが読む。

## 8. まだ確かめていないこと

- 本物の Excel での往復（案件台帳 §11 と同じ。同じ xlsx の部品）。
- 実データの記録は 0 件。置き場は作っていない（オーナーが `init` する）。
- 段階 3（DB の列 `comparison_arm`・`prep_minutes` など、手動登録の入口）は別の承認。今はこの記録から本番の営業台帳へは何も流れない。
