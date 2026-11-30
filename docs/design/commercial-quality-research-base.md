# 商用品質の因果研究ベース（Issue #403、仕様）

状態: **仕様だけ**（2026-11-30）。コード・記録ファイル・既存の規則は変えない。実装の状態は §8（PR 1 実装済み、PR 2・3 は延期）、デザイン以外の研究の記録は §11。調べた対象は develop `2ac3183d`（#417 まで）。
この文書は何も承認しない。画像生成・Codex・worker・実店舗のデータの登録・顧客への送信・公開・デプロイ・成功例への登録は、どれも既存の承認の規則のまま（`docs/operations/claude-autonomy.md`、Issue #403 の「境界」）。
#235 の「複雑な汎用基盤を先に作ることだけを成果としない」に従い、既存の部品を組み合わせて**最小限**の記録・検査・比較だけを作る。

## 0. 目的

Issue #403 でオーナーはデザイン研究の方法を変えた: 対象業種の実在する高品質サイト（今回は ALNEX・REARK）を閲覧し、内部研究として再現・応用し、**なぜ品質が成立するのか**を対照実験で資産化する（2026-11-29 のオーナー決定）。
00〜09-D6 は ChatGPT 側で行われ、原本の ZIP はこの環境に無い（Issue #403 に SHA-256 だけが記録されている）。

この研究ベースは、1 回の実験ごとに次を 1 つの記録に残す（オーナーが求めた項目）:
研究 ID／参照サイトと選んだ理由／原本の場所・出自・SHA／目的と仮説／固定した条件／変えた条件／比較の対象／PC・SP の画面／実際の HTML・CSS／オーナーの評価／AI の補助評価／成功の理由／失敗の理由／因果の確からしさ／異業種へ持ち込める条件／限界／制作の手間と生成回数。

**根本の規則: 「前と後で画像が違う」ことは因果の証拠に数えない。** 因果の段階は、何を固定し何を 1 つだけ変えたかが**ファイルの差分で確かめられ**、かつ**オーナーの評価**があるときだけ上がる（§5）。

## 1. 既存の仕組みの棚卸し（再利用の地図）

重複して作らないために、使うものと足りない所を先に決める。

| 既存の仕組み | 場所 | 何に再利用するか | 足りない所 |
|---|---|---|---|
| 研究ログ（Issue #302 P5） | `lib/design-agent/research-log/schema.ts`（`design_research_entry_v1`・`design_research_decision_v1`・`design_research_state_v1`）、`store.ts`、`review-page.ts`、`scripts/design-research/research.ts`、`docs/operations/design-research-loop.md` | 「公開リポジトリにはメタデータ（SHA・ID・点数・オーナーの言葉）だけ、画像は非公開」の型。`Sha`・`Slug` の zod 型、追記のみのオーナー判断（`decided_by: "owner"`・`recorded_by: "claude"`）、レビュー画面の出力先の検査（scratchpad か `~/sr-runs/review-pages/` だけ、symlink 拒否） | IMAGE_FIRST の生成 run（承認 ID・bundle）専用。仮説・固定条件・変えた条件・因果の段階・異業種の条件の欄が無い。**架空の店だけ**（`SHOP_NOT_FICTIONAL`、DEV-263h）で、#380 の実案件の実験は入れられない |
| 選定台帳（DEV-113） | `lib/design-agent/intelligence/ledger.ts`（`selection_ledger_v1`） | オーナーの発言の種類 `QUOTE_KINDS`（explicit_selection・relative_preference・deferral など）と、状態ごとに必要な発言の種類の対応。「分析者の分類は `classified_by: analyst_not_owner` でオーナーと分ける」型 | CP-* の成功例の版を選ぶ台帳で、実験の因果は扱わない |
| 成功例の原本の照合（Issue #336） | `lib/design-agent/case-study/success-originals.ts`、`scripts/design-artifact/success-originals.ts`、`docs/design/success-originals-handover.md`、`~/second-root-originals/_index/private-originals-index.json`（`sr_private_originals_index_v1`、0600） | **非公開の置き場の型**: 名前を変えずに置く → SHA を記録の値と照合 → ZIP は CRC と `SHA256SUMS` を確かめて `_extracted/<id>/<sha12>/` に展開 → 非公開の索引に書く → 閲覧ページを作り直すたびに照合し直す。疑似復元は `pseudo/` で原本に数えない | 照合先が成功例 37 件の受け渡し一覧に固定。研究の ZIP（Issue #403 の 17 個: SHA の記録がある 16 個＋SHA の無い 09-D1 の試行）は対象外 |
| 成功例の分析記録（#336） | `lib/design-agent/case-study/case-study.ts`（`sr_case_study_v1`、`MIN_COUNTED_ORIGINALS = 3`、`text_only` は数えない） | 証拠の種類（image / page_render / text_only）で数え方を分ける規則。**文章だけの記録は品質の証拠に数えない** | 実験の記録ではない |
| 参照サイトの実画面の記録（DEV-106） | `lib/design-agent/design-image/reference-evidence.ts`、`design-library/research/v03/viewport-evidence-20261025.json`、`docs/design/reference-viewport-evidence.md` | 第三者サイトの記録の型: URL・確認日・1440 / 390 の撮影の結果と SHA（画像は commit しない）・8 観点の観察（自分の言葉、`observed` / `unknown`）・`do_not_transfer`。AI の分析は `primary: claude_session`、ChatGPT は `second_opinion: chatgpt_via_owner`、`human_review: pending` | 「サイトの構成を写さない」前提（Issue #128 の範囲）。#403 の内部再現の方針とは範囲が違う（§3.4） |
| v0.2 研究の橋渡し（DEV-099） | `lib/design-agent/design-image/research-v02.ts`、`docs/operations/design-research-bridge.md` | 参照元の `rights: "analysis_only"`、レビューの状態を上げない（candidate のまま）規則 | 実験ではなく参照カード |
| 成功の原理と失敗の符号 | `design-library/research/quality-pipeline/principles-v1.json`（`success_principles_v1`、P1〜P8、`failure_codes`、`evidence_kind: observed / derived / hypothesis`、C1〜C7） | **失敗の理由の語彙**（`LOWER_SECTIONS_GENERIC`・`READABLE_BUT_FLAT`・`CORE_LOST_IN_REFINEMENT`・`OVERCROWDED_INFO` など）と、証拠の強さの区別。新しい研究の結論を P-code に結び付けて、支持・反証を記録する | 店固有のモチーフを重んじる原理で、#403 の「商用の参照サイトを応用する」方法の結果はまだ入っていない |
| 原本の画像参照レーン（DEV-155/158） | `lib/design-agent/reference-originals/*`、`scripts/design-artifact/reference-original.ts`、`docs/design/reference-original-lane.md` | 「観察（見えたもの・箱）と解釈（inferred）・学ぶ原理（learn）・写さないもの（do_not_copy）を分ける」型。帯・写真の面積（`bands`・`photo_share`）の測定 | 成功例 CP-* の画像専用 |
| Q1 の描画と検査（DEV-303） | `experiments/pages-cms/q1-check.ts`（`serveAndMeasure`・`safeOutDir`）、`q1-render.ts`、`lib/design-agent/frame-ready.ts` | **PC 1440 / SP 390 の描画**: JS 無効、自分のファイル以外への要求は拒否して数える、ページ自身の高さで撮る、横はみ出し・画像欠落・重なり・小さい字・切れた字・外部要求・CSP の検出。出力先はリポジトリの外の空のフォルダだけ | Pages CMS の店のビルド用。任意の静的 HTML フォルダを描く入口は無い（`serveAndMeasure` 自体は dist のフォルダを受け取るので使える）。`q1-render.ts` の `renderPrototype` は監査テストで使える場所が固定（下の注） |
| 比較の数値と一覧画像 | `lib/design-agent/impl-lane/compare.ts`（`compareViewport`：SSIM・色・エッジ・高さ・区画）、`lib/design-agent/compare/metrics.ts`（`pixelDifference`）、`lib/design-agent/compare/contact-sheet.ts`（`writeContactSheet`、PC/SP を並べた PNG） | 版どうしの**どこが変わったか**の測定と、並べた比較画像 | 数値は「違う」を示すだけで、因果も品質も示さない（§5 で明示） |
| 写真の差し替え（DEV-166/189） | `scripts/design-artifact/photo-swap.ts`、`lib/design-agent/quality-pipeline/photo-swap-shops.ts`、`photo-slots.ts` | 「HTML/CSS を変えずに写真だけ差し替え、同じ幅で描く」型（09-D1 と同じ設計） | 店ごとの在庫に固定。研究の任意の版には使えない |
| デザインの写真を git の外に置く（PR #390） | `experiments/pages-cms/design-pictures.ts`（`stageDesignPictures`）、`experiments/pages-cms/design/sorairo/generated-materials.json` | **記録はリポジトリ、バイトは外の置き場、SHA で探して作業フォルダへ写す**型 | 店のビルド専用 |
| 架空の店の素材 | `experiments/pages-cms/auto-fixtures.ts`（架空のカーケア工房「そらいろ」、施工実績 0/3/10/50 件・写真の形）、`bakery-site.ts`・`cafe-fixtures.ts`、`design-library/research/quality-pipeline/poc/*/facts-pack.json` | 実店舗の事実を使わないオフライン実験。**同じ業種（車の施工）**の架空店で #403 の方法を再現でき、パン屋・カフェで異業種の検証ができる | — |
| 全ページで評価するゲート | `docs/design/research-full-page-review-gate.md` | PC/SP の全ページ・比較画像・開ける HTML・検証の明記を毎回の提出物にする規則。承認の対象（Hero / 全体静止 / Web 試作）を記録する | — |
| Identity Lock | `docs/design/identity-lock-research-policy.md`、`lib/design-agent/identity/identity-lock.ts` | 研究 ID・正式名・業種コード・参照元 URL・未確認事項を先に固定する手順 | — |
| AI 監査（advisory） | `lib/design-agent/imagefirst-worker/audit-schema.ts`（`imagefirst_claude_audit_v2`） | AI の評価は `advisory_only`、所見の場所（画像・y 範囲）付き。研究ログには点数だけを書き本文は非公開 | 生成画像の監査用の評価軸 |

注（監査テストの境界）: `tests/unit/design-agent/phase2f/isolation.test.ts` は phase2f（`renderPrototype` など）を読み込める場所を正確なパスで固定し、`experiments/` から `design-agent/research*` への読み込みも禁じている。新しい描画は **phase2f を読み込まず**、`q1-check.ts` の `serveAndMeasure` と `frame-ready` を使う（オーナー承認の追加が要らない道）。

### 1.1 足りない所（この仕様で埋めるもの）

1. **実験の記録の形が無い。** 仮説・固定条件・変えた条件・比較の対象・因果の段階・異業種の条件・手間を持つ記録はどこにも無い。「研究 ID」で引ける台帳も無い（`git grep` で `研究ID`・`hypothesis`・`09-D` の記録は 0 件）。
2. **因果の段階づけが無い。** 既存は「オーナーが選んだか」（ledger）と「証拠の種類」（case-study）までで、変えた条件の数と差分の確認から段階を決める規則が無い。
3. **研究の原本の置き場が無い。** 成功例の照合は 37 件の一覧に固定。#403 の ZIP（ChatGPT 側）を受け取ったときの置き場・照合・索引が無い。
4. **版の差分を機械で確かめる道具が無い。** 「D1 は `assets/vehicle.jpg` だけが違う」は ChatGPT 側の報告で、こちらで確かめる手段が無い。
5. **任意の研究の版を PC/SP で描いて並べる入口が無い。** 部品（`serveAndMeasure`・`writeContactSheet`・`compareViewport`）はあるが、つながっていない。
6. **実案件の実験の扱いが決まっていない。** 研究ログは架空の店だけ。#380 の実験は Issue #403 に文章で残るだけ。
7. **方針の差が文書にない。** DEV-106 の「構成を写さない」と、#403 の「内部研究では積極的に模倣・再現する」（2026-11-29）の範囲の違いが、既存の文書に書かれていない。

## 2. 置き場と公開の境界

リポジトリは公開。**第三者の写真・ロゴ・本文・スクリーンショット・再現 HTML/CSS、権利の確かめられない画像、実店舗の事実・頁・文章は、リポジトリにも Issue・PR・コミットの文にも入れない**（`docs/operations/real-shop-demo-workflow.md` §0、Issue #403「原本管理」）。

| もの | 場所 | Git |
|---|---|---|
| 実験の記録（`sr_design_experiment_v1`） | `design-library/research/commercial-quality/experiments/<research_id>.json` | commit する（文章・数値・SHA だけ） |
| 参照サイトの記録（`sr_design_reference_site_v1`） | `design-library/research/commercial-quality/references/<ref_id>.json` | commit する（URL・確認日・観察範囲・自分の言葉の観察・写さないもの） |
| 系列の目次と状態 | `design-library/research/commercial-quality/series/<series>.json` | commit する |
| 原理の候補（業種横断 / 業種固有） | `design-library/research/commercial-quality/principle-candidates.json` | commit する |
| 原本（会話の ZIP・提供スクリーンショット・再現 HTML/CSS・描画 PNG） | `~/second-root-research/<research_id>/`（0700） | 入れない |
| 非公開の索引 | `~/second-root-research/_index/private-research-index.json`（0600） | 入れない |
| 比較画面・レビュー画面 | Claude の scratchpad → 非公開の claude.ai artifact、または `~/sr-runs/review-pages/` の下 | 入れない |

### 2.1 非公開の置き場（成功例の原本の型をそのまま使う）

```
~/second-root-research/
  <research_id>/originals/<元のファイル名>      会話の ZIP などを名前を変えずに置く（道具は書き換えない）
  <research_id>/originals/pseudo/<ファイル名>   作り直し・近似。原本としては数えない
  <research_id>/variants/<variant_id>/         比較する版（index.html・style.css・assets/）。照合できた ZIP から展開したものか、こちらで作った版
  <research_id>/renders/<variant_id>-<pc|sp>[-<幅>].png   こちらの描画（§4）
  _extracted/<research_id>/<sha12>/             照合できた ZIP の中身（success-originals と同じ規則）
  _index/private-research-index.json            非公開の索引
```

- `~/second-root-originals/` とは分ける。`success-originals.ts verify` が `<ID>/` を成功例の一覧と照合するため、研究のフォルダを混ぜると「記録に無いもの」として扱われ、数え方が混ざる。
- 照合は success-originals と同じ手順を写す（新しい規則を作らない）: SHA-256 を記録の値と比べる → ZIP は CRC-32 と `SHA256SUMS` → 暗号化・ZIP64・リンク・`..` は読まない → 上限（ZIP 256 MiB、展開合計 768 MiB、1 ファイル 64 MiB）。実装では `success-originals.ts` の ZIP 読みと展開の関数を export して共有する（写しを作らない）。
- 判定は 4 つ: `verified`（記録の SHA と一致）／`sha_mismatch`／`unrecorded`（記録に SHA が無い）／`pseudo`。
- 公開の記録には**名前の代わりに中立のラベル**（例 `09C_new_designs`）と SHA を書く。実際のファイル名は、店名を含むことがあるので非公開の索引にだけ書く。

### 2.2 実案件（#380）の実験の扱い

- 研究ログ（DEV-263h）は実店舗を記録しない。この研究ベースも**店の事実・頁・文章・店名は公開の記録に書かない**。
- 公開の記録の `subject` は仮名の参照だけ（`{ "kind": "real_case_pseudonymous", "ref": "S380" }`）。業種コード（`auto_detailing_ppf`）、変えた条件・固定した条件の**種類と寸法**、因果の段階、オーナーの評価の言葉（店の事実を含まないもの）は書ける。
- オーナーの言葉に店の事実が含まれるときは、公開の記録では `owner_words_redacted: true` とし、原文は非公開の索引に置く。
- **判断が要る点（①）:** 仮名でも実案件の実験記録を公開リポジトリに置いてよいか。Issue #403 には既に文章で公開されているが、この仕様は**オーナーの確認があるまで**実案件の記録を commit しない。確認が無ければ、実案件の記録は非公開の置き場に置き、公開側には異業種で再検証した原理の候補だけを置く。

### 2.3 第三者の参照サイト

- 記録するのは URL・確認日・観察した範囲（PC/SP、トップ/下層、どのページ）・選んだ理由・自分の言葉での観察・`do_not_transfer`（写真・ロゴ・実績・認定・保証・価格・本文）だけ。
- オーナー提供のスクリーンショット（例 REARK 19 枚）は非公開の置き場に置き、公開側は枚数と SHA だけ。
- `rights: "analysis_only"`（DEV-099 と同じ）。内部研究の再現は `reproduction_scope: "internal_only"`。

### 2.4 方針の差の明記（DEV-106 との関係）

- DEV-106（Issue #128）の「第三者の画像・文章・ロゴ・**サイトの構成**を写さない」は、その 10 件の観察の範囲の規則として残す。
- #403（2026-11-29 のオーナー決定）は、**内部研究に限って**参照サイトの構成・寸法・設計の手順を再現・応用してよいとした。顧客向けの公開物は、権利を確かめた素材・コード・ロゴ・文章だけを使い、他社の実績・認定・保証・価格を使わない。
- この研究ベースの記録は、すべて `reproduction_scope: internal_only`。公開物へ持ち込むのは、異業種で再検証した**原理**（§6）であって、参照サイトの構成そのものではない。

## 3. 実験の記録 `sr_design_experiment_v1`

形の正本は実装時の zod（`lib/design-agent/commercial-research/schema.ts`、§8）。ここは欄の意味と、オーナーの項目との対応。

### 3.1 例（09-D1 の先行試験を書いた場合）

```json
{
  "schema": "sr_design_experiment_v1",
  "research_id": "CQ380-09-D1-pilot",
  "series": "CQ380",
  "parent_ids": ["CQ380-09-C"],
  "kind": "ablation",
  "subject": { "kind": "real_case_pseudonymous", "ref": "S380", "trade": "auto_detailing_ppf" },
  "references": [],
  "originals": [
    {
      "label": "09D1_photo_trial",
      "sha256": null,
      "location": "conversation_only",
      "provenance": { "made_by": "chatgpt_owner_side", "made_on": "2026-11-28", "source_ref": "https://github.com/ioda47871-byte/second-root/issues/403#issuecomment-…" },
      "verification": "sha_not_recorded"
    }
  ],
  "purpose": "09-C B 案の構造を固定したまま、用途別の高解像度写真への差し替えで質感が変わるかを見る",
  "hypothesis": {
    "statement": "写真の画素の不足（512px 角）が参照サイトとの差の一因である",
    "prediction": "同じ表示寸法で高解像度の写真にすると、オーナーの評価が上がる",
    "falsifier": "差し替え版と元版でオーナーが差を感じない"
  },
  "fixed_conditions": [
    { "dimension": "markup", "note": "HTML/CSS/JS 同一（ChatGPT 側の報告）" },
    { "dimension": "photo.display_size", "note": "PC1440 で 709×714、SP390 で 351×320（両版で一致）" }
  ],
  "changed_conditions": [
    { "dimension": "photo.resolution", "from": "512×512", "to": "1024×1024（1536×1024 からトリミング）" },
    { "dimension": "photo.composition", "from": "コラージュ由来", "to": "個別生成", "intended": false }
  ],
  "comparison": { "baseline": "09C-B", "variants": ["09D1-vehicle"], "diff": { "status": "reported_not_verified", "files_changed": ["assets/vehicle.jpg"] } },
  "renders": [
    { "variant": "09D1-vehicle", "viewport": "pc_1440", "png_sha256": null, "renderer": "conversation_embedded", "js": "unknown", "location": "conversation_only" }
  ],
  "implementation": [{ "variant": "09D1-vehicle", "tree_sha256": null, "location": "conversation_only" }],
  "qa": { "checked": ["4 描画で横溢れ・画像欠落・JS エラーなし"], "unverified": ["ファイル間の遷移", "こちらでの再描画"] },
  "owner_evaluation": { "status": "pending" },
  "ai_evaluations": [],
  "success_reasons": [],
  "failure_reasons": [],
  "causal": {
    "design": "bundled_controlled",
    "grade": "C0",
    "grade_cap_reasons": ["OWNER_EVALUATION_MISSING", "DIFF_NOT_VERIFIED"],
    "confounders": ["解像度と構図が同時に変わった"]
  },
  "transfer": { "status": "untested", "applies_to_trades": [], "conditions": [], "not_applicable_when": [], "tested_in": [] },
  "limits": ["生成画像で実際の施工実績ではない", "埋め込み描画で実遷移は未検証"],
  "effort": { "image_generations": 2, "adopted_generations": 1, "html_variants": 1, "renders": 4, "minutes": null, "made_with": ["chatgpt_owner_side"] },
  "status": "awaiting_owner",
  "boundaries": { "internal_only": true, "not_a_success_case": true, "not_an_approval": true },
  "record_sources": ["https://github.com/ioda47871-byte/second-root/issues/403#issuecomment-…"],
  "recorded_by": "claude",
  "recorded_at": "2026-11-30T00:00:00Z"
}
```

### 3.2 オーナーの項目との対応

| オーナーの項目 | 欄 | 規則 |
|---|---|---|
| 研究 ID | `research_id`、`series`、`parent_ids` | `^CQ[0-9]{1,6}-[0-9A-Za-z]+(-[0-9A-Za-z]+){0,3}$`（CQ = commercial quality、数字は案件の Issue 番号か架空の系列番号）。**一度使った ID は意味を変えない**（§7 の D 番号のずれを繰り返さない）。親は複数可（09-D4 は 09-D3 の C と ALNEX の情報設計） |
| 参照サイトとその理由 | `references[]` → `references/<ref_id>.json` | `ref_id`、URL、業種、選んだ理由（顧客の指定・業種の高品質例など）、確認日、観察範囲。参照なしの実験（00 以外の改変試験など）は空でよいが、系列の記録に参照を持つ |
| 原本の場所・出自・SHA | `originals[]` | `location`: `conversation_only`（ChatGPT の会話・ライブラリだけ）／`private_store`／`repo`。`verification`: `sha_not_recorded`（SHA の記録も無い）／`sha_recorded_unverified`（SHA は記録、バイトは未照合）／`verified_private`（§2.1 で照合）／`repo_tracked`。`made_by`: `chatgpt_owner_side`／`claude`／`codex`／`owner`。`source_ref` に Issue のコメントの URL |
| 目的と仮説 | `purpose`、`hypothesis.{statement, prediction, falsifier}` | 反証の条件（何が起きたら仮説が外れたとするか）を必ず書く。分析だけの実験（09-B）は `kind: "extraction"` で仮説の欄は作った仮説そのもの |
| 固定した条件 | `fixed_conditions[]` | `dimension` は §3.3 の語彙。寸法で確かめたもの（表示寸法など）は値を書く |
| 変えた条件 | `changed_conditions[]` | `from`・`to`。意図しない変化も `intended: false` で必ず書く（09-D1 の構図、09-D2 の見出し・トリミング）。これが因果の段階の上限を決める（§5） |
| 比較の対象 | `comparison.{baseline, variants[], diff}` | `diff.status`: `verified`（§4.1 の道具で計算）／`reported_not_verified`（ChatGPT 側の報告）／`unknown` |
| PC・SP の画面 | `renders[]` | `viewport`（`pc_1440`・`sp_390`・ほかの幅）、PNG の SHA・大きさ、`renderer`（`sr_research_render_v1`＝§4.2／`conversation_embedded`＝ChatGPT 側の埋め込み描画）、`js`（off / on / unknown）。PNG は非公開 |
| 実際の HTML・CSS | `implementation[]` | 版ごとの `tree_sha256`（§4.1 の木の SHA）と各ファイルの SHA。中身は非公開 |
| オーナーの評価 | `owner_evaluation` | §5.3。原文・発言の種類・日付・出典。**AI は書けない** |
| AI の補助評価 | `ai_evaluations[]` | `by`: `claude_session`／`chatgpt_via_owner`／`claude_audit`、`advisory_only: true` |
| 成功の理由 | `success_reasons[]` | `{ statement, evidence: "owner_words" | "measurement" | "ai_inference", principle_refs[] }` |
| 失敗の理由 | `failure_reasons[]` | `{ code, statement, evidence }`。`code` は principles-v1 の `failure_codes` から選び、無ければ `new:` で始めて候補にする |
| 因果の確からしさ | `causal.{design, grade, grade_cap_reasons[], confounders[]}` | §5。`grade` は検査の道具が上限を計算し、記録の値がそれを超えると拒否 |
| 異業種へ持ち込める条件 | `transfer` | §6 |
| 限界 | `limits[]` | 評価者 1 名、PC 中心、埋め込み描画、参照の再現の限界（動画・正確な書体・非提示箇所・実遷移）など |
| 手間と生成回数 | `effort` | 画像の生成回数（不採用を含む）・採用した数・HTML の版の数・描画の数・作業時間（分かれば）・使った道具 |

その他の欄: `kind`（`reproduction` 再現／`ablation` 1 要素の差し替え・改変／`degradation` 意図した改悪／`improvement` 改善／`synthesis` 新規制作・融合／`extraction` 分析／`transfer` 異業種での再検証／`expansion` 下層への展開）、`status`（`draft`／`awaiting_owner`／`evaluated`／`closed`）、`boundaries`（常に `internal_only`・`not_a_success_case`・`not_an_approval` が true）。

### 3.3 条件の語彙（`dimension`）

固定と変更で同じ語を使い、比べられるようにする。

| 群 | 語 |
|---|---|
| 文字 | `type.heading_size`、`type.heading_weight`、`type.family_ja`、`type.family_latin`、`type.body_size`、`type.line_height`、`type.letter_spacing` |
| 色 | `colour.palette`、`colour.accent`、`colour.ground_switch`（白黒の切り替え） |
| 余白・幅 | `space.section_vertical`、`space.inline`、`space.between_elements`、`layout.content_width` |
| 写真 | `photo.resolution`、`photo.display_size`、`photo.aspect`、`photo.composition`、`photo.role`、`photo.reuse_count`、`photo.provenance`、`photo.crop` |
| 構成 | `layout.section_pattern`（2 カラム・交互・カード・縦積み・非対称・全幅ギャラリー）、`layout.section_order`、`layout.section_rhythm`、`layout.shape`（斜線・曲線） |
| ブランド・導線 | `brand.logo_scale`、`brand.logo_position`、`nav.structure`、`cta.style`、`cta.route`（問い合わせ導線） |
| 情報 | `copy.specificity`（具体的な説明）、`copy.text`、`info.categories`、`info.works`（施工例）、`info.service_pages` |
| 実装 | `markup`、`script`、`assets.set`、`page.scope`（トップ / 下層 / 全体） |

語彙は `principle-candidates.json` と同じ場所に版付きで置き、追加はレビューつきの変更にする。

## 4. 画面と HTML の作り方とハッシュ

### 4.1 版の木の SHA と差分（`variant-tree`）

- 版のフォルダ（`variants/<variant_id>/`）のファイルを並べ、各ファイルの相対パスと SHA-256 の一覧を作り、その一覧（正規化した JSON）の SHA-256 を `tree_sha256` とする。リンク・`..`・上限超えは拒否（impl-compare の上限: HTML 384 KiB、CSS 256 KiB、画像 16 MiB、32 枚を出発点にし、研究の版で足りなければ記録して上げる）。
- 2 つの版の差分: 追加・削除・変更のファイル一覧。CSS は宣言の単位でも差分を出す（`lib/design-agent/shop-css/tokenize.ts` の字句解析を再利用できるか実装時に確かめ、できなければファイル単位だけにする）。
- **`changed_conditions` の宣言と差分を照らす。** 例えば `photo.*` だけを宣言したのに CSS が変わっていれば `DIFF_EXCEEDS_DECLARED` で、因果の段階は束ねた対照（C2）が上限になる。

### 4.2 描画（`sr_research_render_v1`）

- `experiments/pages-cms/q1-check.ts` の `serveAndMeasure`（JS 無効、自分のファイル以外は拒否して `Q1_EXTERNAL_REQUEST`、ページ自身の高さ、DEV-098 の frame wait）と `safeOutDir`（リポジトリの外の空のフォルダ）をそのまま使う。phase2f は読み込まない（§1 の注）。
- 幅は PC 1440 と SP 390 を必ず。必要なら 320 / 768 / 1880（09-D2 の 6 幅と合わせられる）。
- 出力は `~/second-root-research/<research_id>/renders/` に PNG と `render.json`（PNG の SHA・大きさ・検出の符号・拒否した要求の数・使った Chromium の版）。
- 限界を記録に残す: JS 無効なので FAQ の開閉・メニュー・フィルターは描かれない（その操作の検査は `unverified` に書く）。Web フォントと外部の画像は拒否されるので、参照サイトの再現で外部を読む版は「再現の限界」として記録する。JS を有効にした描画は、外部への要求を拒否したままでも別の安全の検討が要るので、この仕様の範囲外（§9）。
- ChatGPT 側の描画（`conversation_embedded`）は、こちらで原本を受け取って描き直すまで `png_sha256: null` のまま。**描き直した画像と会話の画像を同じものとして扱わない。**

### 4.3 並べた比較（PC・SP の side-by-side）

- `lib/design-agent/compare/contact-sheet.ts` の `writeContactSheet` で、版ごとに 1 行（PC 1440 と SP 390）の一覧画像を作る。全体の縮小に加え、#403 の原則 6 に従い**原寸の連続スクロールの抜粋**（等間隔の高さで切った PC/SP の組）も作る。
- 差のある場所の測定は `compare/metrics.ts` の `pixelDifference`（全体と最初の画面の、違う画素の割合）。`impl-lane/compare.ts` の `compareViewport` は使わない: 読み込める場所が `tests/unit/design-agent/impl-lane/handoff.test.ts` で正確なパスに固定され（過去の追加はオーナーの指示を根拠にしている）、新しい読み込み先を足すにはオーナーの承認が要る。比較の道具は **`compare/metrics` + `compare/contact-sheet` + q1-check（`serveAndMeasure`・`safeOutDir`）** だけで組む。**数値は「どこが違うか」を示すだけで、品質の上下にも因果にも使わない**（記録の `success_reasons` の根拠に `measurement` を書けるのは、寸法の一致・不一致など事実の確認だけ）。
- 出力先は scratchpad か `~/sr-runs/review-pages/`（研究ログの `review-page` と同じ検査）。オーナーには非公開の claude.ai artifact で見せる。

## 5. 因果の確からしさ

### 5.1 実験の設計（`causal.design`）

| 値 | 意味 | 例（Issue #403） |
|---|---|---|
| `analysis_only` | 比較なし、観察や抽出だけ | 09-B（共通点の抽出） |
| `reproduction_only` | 参照の再現。品質を再現できるかの確認で、要因は分けていない | 00、09-A |
| `observational` | 多くの要素が同時に変わった前後の比較、または比較なしの評価 | 09-C（写真・情報・順序を同時に変更）、09-D5、09-D6 |
| `bundled_controlled` | 基準の版に対し、宣言した束（複数の条件）だけを変えた比較。束の効果は言えるが、束の中のどれかは言えない | 09-D1 先行試験（解像度＋構図）、09-D2（CSS のみ・多数の変化）、09-D3、09-D4、08 |
| `single_variable_controlled` | 1 つの条件だけを変え、ほかの固定が差分と寸法で確かめられた比較 | 03 の各案（見出し 34→24px など、ただし差分はこちらで未確認）、04 の各配色 |

### 5.2 段階（`causal.grade`）

| 段階 | 名前 | 条件（すべて満たす） |
|---|---|---|
| C0 | 未検定 | 下のどれにも当たらない。オーナーの評価が無い・比較が無いものはここ |
| C1 | 観察 | オーナーの評価があり、比較の対象がある。差分は未確認か、多くの条件が同時に変わった |
| C2 | 束ねた対照 | C1 に加え、差分が `verified` で、変わったのが宣言した束だけ（`DIFF_EXCEEDS_DECLARED` が無い） |
| C3 | 単一変数の対照 | C2 に加え、変えた条件が 1 つで `intended: false` の変化が無く、固定条件の寸法（表示寸法など）が描画で一致 |
| C4 | 再現された単一変数 | C3 が別の文脈（別の店・別の業種の架空の店）で同じ向きに再現された、または逆向きの操作（戻す・強める）でも予測どおり |

上限の規則（検査の道具が計算し、記録の値が上回れば拒否）:

- **画像の差（SSIM・画素の差・並べた画像で違って見えること）は段階を上げない。** 段階を上げるのは、差分の確認（何が変わったか）とオーナーの評価（結果）だけ。
- オーナーの評価が `pending`／`none` → C0（`OWNER_EVALUATION_MISSING`）。
- 差分が `reported_not_verified`／`unknown` → C1 まで（`DIFF_NOT_VERIFIED`）。会話の ZIP の 00〜09-D6 は、原本を受け取り照合して差分を計算するまでここ。
- `intended: false` の変化がある → C2 まで（`UNINTENDED_CHANGE`）。
- 描画が `conversation_embedded` だけ → C2 まで（`RENDER_NOT_REPRODUCED`）。
- 評価者が 1 名・PC の画面だけで評価 → 段階は下げないが `limits` に必ず書く（`SINGLE_RATER`・`PC_ONLY_EVALUATION`）。
- **向きを分ける。** 08 は「改悪は再現できるが逆方向では回復しない」。改悪の向きの効果と改善の向きの効果は別の主張として、`causal.direction`（`degrade`／`improve`／`both`）に書く。改悪で品質が落ちた要素を、改善の要素だと書かない。
- オーナーの「感じない」（03 の BDH 以外、04、07 など）は**効果が小さいことの観察**として記録し、「その要素は無関係」とは書かない（`null_result: true`、効果の上限だけを言う）。

### 5.3 オーナーの評価と AI の評価を分ける

```json
"owner_evaluation": {
  "status": "given",
  "words_verbatim": "BもCもいいですが、Cの方がいいと思います。",
  "quote_kind": "relative_preference",
  "given_on": "2026-11-29",
  "source_ref": "https://github.com/ioda47871-byte/second-root/issues/403#issuecomment-…",
  "decided_by": "owner",
  "recorded_by": "claude",
  "interpretation": { "by": "chatgpt_via_owner", "text": "比較順の B＝ALNEX 型、C＝REARK 型と解釈", "confidence": "inferred" }
}
```

- `words_verbatim` はオーナーの言葉そのまま（Issue・チャットに書かれたもの）。要約・言い換えは `interpretation` に分け、誰の解釈か（`claude_session`／`chatgpt_via_owner`）と確かさ（`stated`／`inferred`）を書く。
- `quote_kind` は選定台帳の `QUOTE_KINDS` を読み込んで使う（新しい語彙を作らない）。#403 では `relative_preference`（「C の方がいい」）、`preference_without_adoption`（「いいと思います」）、`explicit_rejection` に近いもの（「どっちもチープに感じる」）などに当たる。どれも**成功例への採用ではない**。
- `ai_evaluations[]` は常に `advisory_only: true`。AI の点数・所見で `owner_evaluation` を埋めない、段階を上げない、`success_reasons` の根拠を `owner_words` にしない（検査で拒否: `AI_AS_OWNER`）。
- オーナーの評価が「どれもいい」「感じない」でも、それを AI が「合格」に言い換えない。
- 記録は Claude がオーナーの言葉を写したもので、本人の電子署名ではない（#364 の原則 5 と同じ）。

## 6. 異業種への一般化

- `transfer.status`: `untested`（既定）／`tested_holds`／`tested_fails`／`not_applicable`。
- `applies_to_trades`: 業種コード（`auto_detailing_ppf`・`bakery`・`cafe`…）。`conditions`: 持ち込める条件（例「写真の素材が大画面の解像度を持つ」「実績の写真がある」「黒基調・高級感が顧客の指定」）。`not_applicable_when`: 持ち込めない条件（例「店の固有のモチーフが主役の業態」）。
- `tested_in`: 異業種で再検証した実験の `research_id`（`kind: "transfer"`）。架空の店（§7.2）で行う。
- **原理の候補**（`principle-candidates.json`）: #403 の共通原則 1〜6 を候補として登録し、各候補に支持・反証の実験 ID、業種固有か業種横断か、段階を書く。業種横断と書けるのは、**2 業種以上**で `tested_holds` の実験（段階 C2 以上）があるときだけ。
- principles-v1（P1〜P8）との関係を候補ごとに書く（支持・補完・緊張）。例えば #403 の「参照サイトの構成を応用する」は P1「店固有のものが構造に翻訳される」と緊張しうるので、どちらが勝つかを決めず、条件（顧客の業種・素材・指定）で書き分ける。principles-v1 を書き換えるのは別の PR とオーナーの確認による。

## 7. Issue #403 の実験の写し方

### 7.1 遡って記録する（00〜09-D6、文章だけ）

原本はこの環境に無いので、すべて `location: "conversation_only"`・`verification: "sha_recorded_unverified"`（09-D1 の先行試験だけ `sha_not_recorded`）・描画は `conversation_embedded`・差分は `reported_not_verified`。段階は §5.2 の上限で **C1 まで**（オーナーの評価が無いものは C0）。SHA は Issue #403 のコメント（2026-11-28）と各回のコメントにあるものを写す。

| research_id | kind | design | 原本のラベル（SHA の先頭 12 桁） | オーナーの評価（原文の要旨、quote_kind の候補） | 上限の段階 |
|---|---|---|---|---|---|
| CQ380-00 | reproduction | reproduction_only | ALNEX_reference_reproduction（`7e37d02586e1`） | 「チープさを感じませんでした」（preference_without_adoption） | C1 |
| CQ380-01 | ablation | bundled_controlled（画像 11 箇所） | ALNEX_photo_experiment_01（`b1e19154ccfd`） | 設備/技術紹介付近のみ違和感（個別の画像は不明）。**Issue には要約しか無く、オーナーの原文ではない** → `interpretation` にだけ入れ、`words_verbatim` は空。理由の符号 `OWNER_WORDS_NOT_VERBATIM` で C0 に抑える | C0 |
| CQ380-02 | improvement | bundled_controlled（3 項目） | ALNEX_text_experiment_02A（`fd3c9b8db772`） | 「どっちもいい感じに見える」 | C1 |
| CQ380-03-{B..H} | ablation | single_variable_controlled（H は複合） | ALNEX_typography_experiment_03（`a259003133e2`） | 「BDH以外はいいと思いました」→ B・D・H を `degrade` の向きで、ほかは `null_result` | C1 |
| CQ380-04-{…} | ablation | single_variable_controlled | ALNEX_color_experiment_04（`6d340ad647a9`） | 「感じません」→ `null_result` | C1 |
| CQ380-05-{…} | ablation | single_variable_controlled（幅・写真寸法が連動、`intended: false`） | ALNEX_spacing_experiment_05（`229cc4419ad0`） | 「CとFかな、でもそこまで感じない」 | C1 |
| CQ380-06-{B..F} | ablation | single_variable_controlled | ALNEX_scale_experiment_06（`7ad7134cc7fa`） | 「B,D以外はあまり感じなかった」→ B（縮小）・D（横長）を `degrade` | C1 |
| CQ380-07-{…} | ablation | single_variable_controlled | ALNEX_layout_experiment_07（`e38c7bbef55b`） | 「画像以外はあまり感じないかも」 | C1 |
| CQ380-08 | degradation（A1/A2）＋ improvement（B1/B2） | bundled_controlled | SecondRoot_experiment_08（`cf64ff1cc005`） | 「どっちもチープに感じるな」→ 改悪は再現、改善は回復せず（`direction` を分ける） | C1 |
| CQ380-09-A | reproduction | reproduction_only | REARK_reference_reproduction_09A（`ab21b330e904`） | 「感じません」（チープさを感じない） | C1 |
| CQ380-09-B | extraction | analysis_only | なし（分析） | なし | C0 |
| CQ380-09-C | synthesis | observational | 09C_new_designs（`3fa6aa9ea7dd`） | 「とてもよくなりました、なぜ？…あと一歩足りません」 | C1 |
| CQ380-09-D1-pilot | ablation | bundled_controlled（解像度＋構図） | 09D1_photo_trial（SHA は Issue に無い → `null`） | なし | C0 |
| CQ380-09-D2 | improvement | bundled_controlled（CSS のみ・多数） | 09D2_rhythm_comparison（`03cfd92c428c`） | 「ヘッダーにでかでかとロゴがあった時の方が迫力があった…デザインに負けている」 | C1 |
| CQ380-09-D3 | synthesis（ALNEX 型 / REARK 型） | bundled_controlled | 09D3_reference_layouts（`e4575169b622`） | 「BもCもいいですが、Cの方がいいと思います」（relative_preference） | C1 |
| CQ380-09-D4 | synthesis（C＋ALNEX の情報設計） | bundled_controlled | 09D4_C_hybrid（`c0177118caa9`） | 「いいと思います。施工例がないのが気になります」 | C1 |
| CQ380-09-D5 | expansion（施工例） | observational | 09D5_works（`6f1c0af94500`） | 評価待ち | C0 |
| CQ380-09-D6 | expansion（サービス詳細 4 ページ） | observational | 09D6_service_pages（`6143b3d08db2`） | 評価待ち | C0 |

- 03〜07 は案ごとに 1 記録（例 `CQ380-03-B`）にし、基準 A を `baseline` にする。ZIP は 1 つなので、同じ `originals` を共有する。
- 08 の B1/B2 と 09-C 以降は実案件の素材を使う → §2.2 の判断（①）が済むまで commit しない。00〜07・09-A は参照サイト（ALNEX/REARK）の再現と改変で、実案件の事実は含まないが、#380 の顧客の指定（黒基調・高級感）を前提にしているので、同じく①の確認の後に commit する。
- 原本を受け取ったら: §2.1 で照合 → 版を展開 → §4.1 で差分を計算 → §4.2 で描き直す → 段階を計算し直す（記録は新しい版の記録として追記し、前の記録は消さない）。

### 7.2 09-D の番号の対応（計画と実際のずれ）

Issue #403 の本文の計画（2026-11-28）と、実際に行った D1〜D6 は番号の意味がずれた。**使った番号は実際に行ったものに固定**し、計画の残りには新しい番号を振る。

| 番号 | 本文の計画 | 実際に行ったこと | 状態 |
|---|---|---|---|
| D1 | 構造を固定し用途別の高解像度写真へ差し替え | 先行試験（写真 1 点） | 残りの写真は未完 |
| D2 | 写真/文章/背景/区画のリズムを強化 | 計画どおり | 評価済み（ロゴの指摘） |
| D3 | 確認済みの事実で強み・製品の表現を改善 | **参照サイトの構成の直接応用**（ALNEX 型 / REARK 型） | 評価済み（C 優位） |
| D4/5 | ロゴ・アクセント色、ヘッダー・ボタン・問い合わせ導線 | D4＝C 案＋ALNEX の情報設計、D5＝施工例の一覧・詳細 | D4 評価済み、D5 評価待ち |
| D6 | PC1440 以上・SP390 の原寸比較と検査、オーナーの判断 | **サービス詳細 4 ページ** | 評価待ち |
| D7 | 合格後のみ下層へ展開 | 未実施（D5・D6 で一部の下層は既に作った） | — |

計画の残りの割り当て（提案。オーナーの確認後に使う）:

| 新しい番号 | 中身 | 設計 |
|---|---|---|
| D7 | 合格したトップを固定して下層へ展開（計画どおり。D5・D6 の下層を含めて全体の整合を見る） | expansion |
| D8 | **大きなロゴの復活だけ**の対照版（D2 の評価を受けた ① で、まだ作っていない） | single_variable_controlled（`brand.logo_scale` だけ） |
| D9 | D1 の残り: 用途別の個別写真を全点、同じ表示寸法で | bundled_controlled（`photo.resolution` を固定寸法で）。構図の変化を `intended: false` で記録 |
| D10 | 打ち合わせで確認した事実による強み・製品の表現（計画の D3） | improvement（事実の確認が前提） |
| D11 | ナビ・問い合わせ導線・アクセント色（計画の D4/5 の残り） | 1 要素ずつの ablation |
| D12 | PC1440 以上・SP390 の原寸比較と全検査、参照 2 社との比較でのオーナー判断（計画の D6） | 検査と評価 |

### 7.3 架空の店でのオフライン実験

実店舗の事実を使わず、同じ方法をこちらの環境で**照合できる形で**繰り返すための道。

- **同じ業種**: 架空のカーケア工房「そらいろ」（`experiments/pages-cms/auto-fixtures.ts`、`auto-site.ts`、写真は `generated-materials.json` の記録と git の外の置き場 `~/second-root-trial/sorairo-source`）。09-D の方法（参照の構成の応用、写真の差し替え、ロゴの大きさ）をここで単一変数の対照として作り直し、差分と描画を `verified` にできる。
- **異業種**: 架空のパン屋（`bakery-site.ts`、`design-library/research/quality-pipeline/poc/bakery/`）・架空のカフェ（`cafe-fixtures.ts`）・架空の和菓子屋（`design-library/phase2f/wagashi-facts-pack.json`）。§6 の `transfer` の実験に使う。
- 写真は架空の店の記録にある SHA のものか、単色の合成 PNG だけ。第三者の写真・権利の確かめられない画像は使わない。参照サイトの再現の HTML/CSS を架空の店の版に持ち込むときも、版は非公開の置き場に置く（内部研究の再現の産物なので）。
- 架空の店の実験は `subject.kind: "fictional_shop"` で、§2.2 の判断を待たずに commit できる。

## 8. 最小の実装計画

既存の部品を使い、新しいのは 1 つのモジュールと 1 つの CLI だけ。各 PR は小さく、独立レビューと全 CI を通す。

**状態（2026-11-30）:** PR 1 は実装済み（branch `feature/research-base-pr1-schema`、head `eff66f15`。オーナーの指示で保持）。**PR 2（CLI）と PR 3（描画と並べた比較）は延期**（オーナーの停止の指示、2026-11-30）。再開するときも、比較の道具は §4.3 のとおり `compare/metrics` + `compare/contact-sheet` + q1-check で組み、`impl-lane/compare` は読み込まない。PR 4（遡った記録）は①の判断待ち。

### PR 1: 形と検査（純粋、ファイルを書かない）— 実装済み

- `lib/design-agent/commercial-research/schema.ts`（zod だけ）: `sr_design_experiment_v1`・`sr_design_reference_site_v1`・条件の語彙。`Sha` は `research-log/schema.ts` から読み込む。`QUOTE_KINDS` は、選定台帳（DEV-113）のモジュールを読み込めるのがその CLI だけ（その隔離テスト）なので写しを置き、単体テストで台帳の値と一致することを固定した（違えばテストが落ちる）。系列と原理の候補の形は未実装。
- 実装で足したもの: オーナーの評価が要約だけ（`words_verbatim` が空、`interpretation` が必須）のときは C0（`OWNER_WORDS_NOT_VERBATIM`）。実案件の記録は①の判断まで `REAL_CASE_NOT_CONFIRMED` で拒否。
- `lib/design-agent/commercial-research/check.ts`（純粋、eff66f15 で実装した範囲）: 形の検査、§5.2 の段階の上限の計算（`gradeCap(record) → { grade, reasons[] }`。`DIFF_EXCEEDS_DECLARED`・`UNINTENDED_CHANGE` は**上限の理由**として段階を下げる）、`AI_AS_OWNER` の拒否、失敗の符号が principles-v1 の `failure_codes` にあるか（無ければ `new:` の接頭辞）、`boundaries` が常に true、`DUPLICATE_ID`・`REPLICATION_UNKNOWN`、`OWNER_WORDS_NOT_VERBATIM`（C0 に抑える）、実案件の記録は `REAL_CASE_NOT_CONFIRMED` でそもそも拒否。**未実装**: 店名・電話・住所らしい値の検査（実案件を拒否しているため今は不要。実案件を受け入れるときに Identity Lock・facts の検査を流用して足す）、使った ID の意味が変わったときの拒否。
- テスト（架空のデータだけ）: 段階の上限の各規則（画像の差だけでは上がらない、評価なしは C0、差分未確認は C1、意図しない変化は C2、など）、AI の評価でオーナーの欄を埋めると拒否、使った ID の意味を変えると拒否（既存の記録との照合）。
- 架空の店の記録 1 件（例 `CQF01-01`、そらいろでのロゴの大きさの対照）を見本として入れる。

### PR 2: CLI（記録の作成・検査・差分・照合）— 延期

`scripts/design-research/commercial.ts`（研究ループの `research.ts` とは分ける。研究ループは IMAGE_FIRST の生成 run 用で、架空の店に限る規則を持つため）:

- `new <research_id> --kind … --series … [--parent …]` — 記録の雛形を書く（既にあれば拒否）。
- `check [<file>…]` — すべての記録を検査し、段階の上限を出す。CI で `design-library/research/commercial-quality/` を検査する。
- `owner <research_id> --words … --quote-kind … --source …` — オーナーの評価を書く（追記のみ、前の評価は `superseded` で残す）。
- `verify-originals --root ~/second-root-research` — §2.1 の照合と非公開の索引（success-originals の `readZip`・`checkSha256Sums`・`readRegularFile`・`checkPrivateRoot` は既に export されているので、そのまま共有する）。
- `tree <variant dir>` / `diff <a> <b>` — §4.1 の木の SHA と差分（読むだけ）。`--record` を付けると `comparison.diff` を `verified` にして記録の新しい版を書く。
- 書く先: 記録は `design-library/research/commercial-quality/` の下だけ。非公開の索引は `~/second-root-research/_index/` だけ（0600、リポジトリの中なら拒否）。

### PR 3: 描画と並べた比較 — 延期

- `scripts/design-research/commercial-render.ts`: 版のフォルダを `serveAndMeasure`（q1-check）で PC 1440 / SP 390（と任意の幅）に描き、PNG を非公開の置き場へ、SHA と検出の符号を `render.json` に書く。phase2f も `impl-lane/compare` も読み込まない（どちらも読み込める場所がテストで固定されている）。
- `--sheet`: `writeContactSheet` で版ごとの PC/SP の一覧画像と、等間隔のスクロール抜粋を作り、`pixelDifference` の数値を添えたレビュー画面（HTML）を scratchpad に書く（研究ログの `review-page` の出力先の検査を共有）。オーナーには非公開の artifact で見せる。
- テスト: 架空の版 2 つ（CSS の 1 宣言だけが違う）で、差分が 1 宣言だけと出ること、描画が外部要求を拒否して数えること、出力先がリポジトリの中なら拒否すること。

### PR 4（任意、オーナーの判断の後）: 遡った記録

- §7.1 の 18 系統の記録を、①の判断に従って commit（または非公開の置き場へ）。

### しないこと

- 新しい画像生成・Codex・worker の経路を作らない。研究ログ・IMAGE_FIRST の正式な順序・成功例の数え方・承認のゲートを変えない（#403 の境界）。
- JS を有効にした描画、参照サイトの自動の撮影（クロール）は作らない（§9）。
- 成功例（`design-library/success-cases/`）への登録や、principles-v1 の書き換えはしない。

## 9. 判断が要る点と、範囲の外

1. **（①）実案件の実験記録を公開リポジトリに置くか**（§2.2）。既定は「オーナーの確認まで commit しない」。
2. **研究 ID の接頭辞と番号**（`CQ380-…`、§7.2 の D7 以降の割り当て）。
3. **原本の受け渡し**: ChatGPT の会話・ライブラリから 17 個の ZIP（SHA の記録があるもの 16、09-D1 の先行試験は SHA の記録なし）を `~/second-root-research/<research_id>/originals/` に名前を変えずに置くのはオーナーの作業（success-originals の受け渡しと同じ）。置かれるまで、すべて `sha_recorded_unverified` のまま。
4. **JS を有効にした描画**（FAQ・メニュー・フィルターの状態の撮影）: 外部への要求を拒否したままでも、研究の版のスクリプトを実行することになるので、別の安全の検討とオーナーの承認が要る。それまで操作は `unverified`。
5. **参照サイトの撮影**: DEV-106 と同じく、URL を限ったオーナーの許可の範囲でだけ（ログイン・アクセス制限の回避・有料サービス・定期の再取得なし）。この仕様は撮影の道具を作らない。
6. **評価者が 1 名であること**: 段階の名前を「効果の確定」と読まない。C3・C4 でも「このオーナーの評価での」効果である。

## 10. 関係

Issue #403（本研究）・#380（実案件）・#336（成功例の原本の照合）・#364（写真入りの第 2 審査、研究の成果は審査改善の候補）・#193（品質優先パイプライン、原本・失敗例 DB）・#235（North Star、汎用基盤を先に作らない）・#263 / DEV-263h（実店舗のデータを repo に入れない）・#302 P5（研究ログ）・DEV-106（参照サイトの実画面の記録）。

## 11. ほかの研究の記録（情報設計・集客と問い合わせの導線・業務の改善）

オーナーの指示（2026-11-30）: 商用品質の研究ベース（本書と PR 1）は保持する。そのうえで、デザイン以外の研究も記録として積み上げる。**それらを `sr_design_experiment_v1` に押し込まない。** この節は文書だけで、形の実装・記録の追加はしない。

### 11.1 なぜ分けるか

- `sr_design_experiment_v1` の欄（版の木の SHA、PC/SP の描画、条件の語彙 `type.*`・`photo.*`・`layout.*`、§5.2 の上限の規則）は、**同じページの版どうしを並べて見る**実験のためのもの。
- 情報設計・導線・業務の研究は、比べる単位（ページ構成、問い合わせまでの経路、作業の手順）も、結果の測り方（オーナーの評価だけでなく、到達・問い合わせの件数、作業時間）も違う。同じ形に入れると、空欄と的外れな上限の理由が増え、因果の段階が誤って読まれる。

### 11.2 共通の部品だけを共有する

| 共通の部品 | 中身 | 今の置き場 |
|---|---|---|
| 研究 ID | `<接頭辞><系列>-<番号>`、一度使った ID の意味を変えない。接頭辞は研究の種類ごと（例 `CQ` デザイン、`IS` 情報設計、`AF` 集客と導線、`OP` 業務） | 本書 §3.2（`RESEARCH_ID_RE` は `CQ` 専用。ほかは各形で定義） |
| 出自と SHA | `originals[]`（`label`・`sha256`・`location`・`provenance`・`verification`）、非公開の置き場と索引の型（§2.1） | `commercial-research/schema.ts` の `Original`（今は export していない `const`。2 つ目の形を作るときに export するか共通の部品へ移す） |
| オーナーと AI の評価の分離 | オーナーの言葉そのまま＋発言の種類（DEV-113 の `QUOTE_KINDS`）＋出典、`decided_by: owner`・`recorded_by: claude`、要約だけなら最高でも C0、AI の評価は `advisory_only` の別の欄 | `commercial-research/schema.ts` の `OwnerEvaluation` と `check.ts` の `AI_AS_OWNER` |
| 公開と非公開の分け方 | 公開の記録は文章・数値・SHA だけ。第三者の素材、実店舗の事実・数値、顧客の非公開情報は非公開の置き場（§2） | 本書 §2 |
| 因果の段階（使える場合だけ） | C0〜C4 の考え方（比較・差分の確認・単一の変更・オーナーの評価・再現）。**結果の測り方が形ごとに違うので、上限の規則は各形で定義する**。観察だけの研究は「段階なし」（`causal: null`）でもよい | 本書 §5 |
| 境界 | `internal_only`・`not_an_approval` を常に true | `commercial-research/schema.ts` |

実装するときは、共通の部品を `commercial-research/schema.ts` から小さな共通モジュールへ移すか、そこから読み込む（写しを作らない）。どちらにするかは、2 つ目の形を実装するときに決める。PR 1 のコードは今は変えない。

### 11.3 形の提案（名前と中心の欄だけ）

| 形 | 何を記録するか | 中心の欄（共通の部品に加えて） | 因果の段階 |
|---|---|---|---|
| `sr_info_structure_study_v1`（情報設計） | 業種ごとのページ構成・情報の順序・下層の分け方の観察と比較（参照サイトの構成の分析を含む） | 対象の業種、観察したサイトとページの範囲、ページ・区画の一覧と役割、情報の順序、ナビの構造、比較した構成の案、オーナーの評価 | 構成の案どうしを比べたときだけ。観察は段階なし |
| `sr_acquisition_funnel_study_v1`（集客と問い合わせの導線） | 検索・SNS・地図から問い合わせまでの経路、問い合わせの入口（ボタン・フォーム・電話・LINE）の置き方と項目 | 経路の段（入口→ページ→問い合わせ）、測った値（件数・割合）とその出所と期間、変えた導線の要素、比較の対象、測り方の限界 | 測った値があり、変えた要素が 1 つで期間・条件が揃うとき。件数が少ない・期間が違うときは上限を下げる。個人の連絡先・問い合わせの本文は公開の記録に入れない |
| `sr_business_ops_study_v1`（業務の改善） | 制作・営業・納品・CMS 更新などの作業手順の改善（作業時間、手戻り、オーナーの手間） | 対象の作業、前と後の手順、測った値（時間・回数）、変えた手順の要素、オーナーの負担の評価 | 前後の比較で手順の変更が 1 つのときだけ。業務の記録は承認・送信・デプロイの規則を変えない |

- **情報設計の研究は別の線で進んでいる**: `docs/design/info-structure-research/`（branch `feature/info-structure-research`、作業中）が `sr_info_structure_study_v1` を**文書の水準で**定義する。本書の上の表はその名前に合わせた位置づけだけで、欄の正本はその文書とする。両者が食い違ったら、その文書を優先し、本書を直す。
- 集客と業務の形は提案だけ。作るときは、本書と同じく既存の部品の棚卸しから始める（営業の記録 `lib/sales/*`、送信と問い合わせの記録、CMS の更新の記録など、すでにある記録と重ねて作らない）。
- どの形も、実店舗の事実・顧客の数値を公開の記録に入れない（DEV-263h）。実案件の記録を公開リポジトリに置くかは、§9 ①と同じくオーナーの判断を待つ。
- デザインの研究（`sr_design_experiment_v1`）の記録は、情報設計・導線の研究の記録を `parent_ids` のような欄で参照できるようにする（例: 情報設計の研究で決めた構成を固定して、デザインの対照実験をする）。参照は ID だけで、互いの欄を写さない。
