# 営業対象の業種横断化（設計・調査）

- 位置づけ: Issue #422（SR-SALES-001〜009）と 2026-11-30 のオーナー方針への設計。**検証候補の設計であり、営業条件の変更・本番の切替・DB migration の適用・送信の承認ではない。**
- 種類: 調査（読むだけ）＋設計＋架空データだけの助言用モジュール（`lib/sales/targeting/cross-trade-evaluator.ts`、本番の経路に繋いでいない）。
- 読んだもの: `origin/develop`（2ac3183d）と `origin/main`（fe388c3c、本番）の `lib/sales/`・`supabase/migrations/`・`ops/sales-agent/RUN_PROMPT.md`・`docs/MVP_SPEC.md`・`app/admin/sales/`・`components/admin/`・`components/demo/`・`lib/design-agent/`（業種に触れる部分）・`lib/demo-version-package/seed-*.ts`・`tests/unit/sales/run-prompt.test.ts`、`docs/design/cms-seo-trade-generalization.md`（CMS 側の業種一般化）。
- 公開文書なので、実在の見込み客・顧客・参考サイトの名前、商談の詳細は書かない。具体例はすべて架空。

## 0. 要点

1. **今の営業対象は「名古屋市・パン屋／焼菓子店／カフェ・公式サイトなし（または第一者メールあり）」に、複数の層で固定されている**（§1 の L1〜L10）。主なものは、型（`CATEGORIES`）・入口の検査（`checkTarget`）・ingest の schema（`z.enum(CATEGORIES)`）・DB の check 制約（`category`・`template`・名古屋の住所・チャネル）と送信時の再検査・デモのテンプレート（`TEMPLATE_BY_CATEGORY` → 3 つの React テンプレート）・デザイン連携の schema（`design-bridge-schema.ts` の enum）・管理画面の表示・Operational Claude の prompt と、その prompt の文言を固定するテスト。
2. **評価基準や prompt だけを変えても業種横断にはならない**（オーナーの指摘のとおり）。prompt で美容室や工務店を探させても、ingest の schema が 400 で、通っても `checkTarget` が `unsupported_category` で、さらに DB の check 制約が拒む。逆に「既存サイトが弱い店」は業種に関係なく、チャネル規則（`site_without_email`）で落ち、90 日間「却下の記憶」に入る。
3. **紹介・手動で見つけた候補を台帳に入れる経路が無い**。`sales_prospects` に行を作れるのは Operational Claude の run（`sales_persist_candidate`）だけで、名古屋・3 業種・チャネル規則・1 日 5 件の上限を必ず通る（ローカルの seed は検証用で、架空店も `bakery` を名乗らされている）。
4. 設計（§2〜§7）: 業種に依らない評価基準（本業の継続・少人数・Web の課題・紹介／信頼の需要）を、**公開情報で確かめた事実だけで採点**し、仮説・紹介者の話は採点しない。収入・売上・意欲・忙しさは推測しない（入力されても拒む）。デモは 1 案＋同業の実在優良サイトとの比較（SR-SALES-001）。デモあり／なしの比較を、決めた指標と事前の割り付けで行う。
5. 変更は段階に分ける（§8）。**段階 0〜1（文書・助言モジュール・台帳への記録の仕方）は今の承認の範囲**。業種の enum を外す DB migration、名古屋以外、既存サイトのある店への営業（チャネル規則の変更）、手動登録の入口、Production・Staging への適用、prompt の本番切替は、それぞれ**オーナーの個別承認**（MVP 重大変更・Protected Scope）が要る。
6. 既に出来ているもの（ingest・重複排除・DNC・除外リスト・送信承認・事実パック・デモの版・ファネル計測・`sales_prospect_insights`）は作り直さない。業種と入口の結合を外し、評価と比較の記録を足すだけにする。

## 1. 結合の地図（現状、develop と main）

main（本番）は develop より古い（migration は 2026-09-28 までの 16 本）が、**業種・地域・チャネルの規則は develop と同じ**（`lib/sales/types.ts`・`eligibility.ts`・`channel.ts`・core migration・RUN_PROMPT §1 を両方で確認）。develop で加わったもの（送信承認、却下の記憶、insights、デモの版、事実パック）も、業種の結合を外していない。実 DB にどの migration が当たっているかは、この調査では確かめていない（読むだけの範囲外）。

### 1.1 層ごとの結合

| 層 | 場所 | 何が固定されているか | 業種を足すと |
|---|---|---|---|
| L1 型 | `lib/sales/types.ts` `CATEGORIES`・`TEMPLATE_BY_CATEGORY` | 3 業種と 3 テンプレートの対応 | `Record<Category, …>` を持つ全ファイルが型エラーで止まる（下の L5・L7） |
| L2 入口の検査 | `lib/sales/eligibility.ts` `checkTarget` | 3 業種＋名古屋市 | `unsupported_category` / `outside_nagoya` で却下（記憶はしない） |
| L3 ingest schema | `lib/sales/ingest-schema.ts` `discoveredStub.category = z.enum(CATEGORIES)` | discovered の stub は 3 業種だけ | 400 `invalid_request`（verified 側は `string` で受けて L2 で却下） |
| L4 DB 制約 | `20260927000000_sales_agent_core.sql` | `sales_prospects.category in (3)`、`sales_prospects_nagoya`（住所が `愛知県名古屋市%`）、`sales_demos.template in (3)`、チャネル制約（Instagram は `website_status='not_found'` かつメールなしだけ） | migration なしには行が入らない。`sales_persist_candidate` は 4 つの migration（20260927000100・20261009000000・20261018000000・20261107000000）で定義・再定義されているが、どれも同じ列をそのまま insert する |
| L4' 送信時の再検査 | `20261107000000_sales_send_approval.sql` `sales_assert_channel_eligible`、`20261110000000` | 送る瞬間にもチャネル規則を再確認 | prompt を変えても送信できない |
| L4'' 事実パック→デモ | `20261116000000`・`20261117000000` | `p.category \|\| '_v1'` でテンプレート名を作る（必須キーに `category`） | 新業種は `template` の check で失敗 |
| L5 デモ表示 | `lib/sales/demo-content.ts`（`DemoTemplate`・`CATEGORY_LABEL`・解析時に category と template の一致を要求）、`components/demo/renderDemo.tsx`（3 テンプレートの switch）、`components/demo/info.ts`（「名古屋市◯区の<業種>」）、`ProfileRenderer.tsx` `CATEGORY_EN` | 公開デモの見出し・業種名 | 解析が `null` を返し、デモ頁が出ない |
| L6 デザイン連携 | `lib/sales/design-bridge-schema.ts`（`category: z.enum([...3])`）、`lib/design-agent/defaults.ts`（業種ごとの既定 profile）、`prompts.ts`（「category から判断」） | AI デザイン job の入力 | job の検証で拒否 |
| L7 管理画面・計測 | `TodayCard.tsx`（「名古屋市◯区・<業種>」）、`history/page.tsx`・`FactsPanel.tsx`・`lib/sales/evidence.ts`（「対象（名古屋市・3業種）」）・`lib/sales/metrics.ts`（業種ラベル）、view `sales_metrics`（category でグループ化。こちらは列の値に依らない） | 表示と集計 | ラベル欠落（型で止まる） |
| L8 prompt | `ops/sales-agent/RUN_PROMPT.md` §1・§3（3 業種・名古屋・「公式サイトがなく Instagram で発信」・業種の決め方）、`tests/unit/sales/run-prompt.test.ts`（文言を `toContain` で固定） | 探す対象 | prompt を変えるとテストが落ちる。変えても L2〜L4 が拒む |
| L9 送信文・デモの枠 | `lib/sales/messages.ts` 署名「名古屋の小さなお店のホームページ制作」、`draft.ts` 件名「ホームページのご提案」、`lib/admin/followup.ts:8`（フォローの既定件名、同じ文言）、`DEMO_DISCLAIMER`「貴店の公式サイトではありません」、公開デモの枠 `components/demo/DemoFrame.tsx:37`・`components/demo/VersionShareFrame.tsx:31`（「名古屋の小さなお店のホームページ制作」） | 文言 | 業種を問わず使えるが、「既存サイトの改善」提案には合わない文面（「ホームページのご提案」だけ） |
| L10 seed・検証用 | `lib/demo-version-package/seed-s0.ts`（`S0_FACTS_CATEGORY_UNSUPPORTED`）、`seed-rin.ts`・`seed-sendable.ts`（架空の別業種も `bakery`/`bakery_v1` を名乗る） | ローカル検証 | 研究で作った他業種の架空店が、台帳上はパン屋になっている |

### 1.2 「既存サイトが弱い店」が落ちる場所（業種と別の結合）

| 段 | 規則 | 結果 |
|---|---|---|
| prompt §1・§3.1 | 公式サイトがあり第一者メールがない店は「候補にしない」、見つかったら「優先度を下げる」 | 探されない |
| `channel.ts` `decideChannel` | `present` ＋メールなし → `site_without_email` | 却下 |
| `discovery.ts` `DURABLE_REJECTIONS` ＋ `sales_rejected_candidates` | `site_without_email` だけが**90 日記憶される** | 以後 `known` として verify もされない |
| DB `sales_prospects_channel_instagram` | Instagram は `not_found` だけ | 行が入らない |
| 送信時 `sales_assert_channel_eligible` | 同上 | 送れない |

→ SR-SALES-008 の「弱い既存サイト」の店は、**第一者の公開メールがある場合だけ**今の仕組みで扱える（`email` チャネル）。Instagram しか連絡手段のない「既存サイトあり」の店は、5 層で止まる。ここを変えるのは MVP_SPEC §3.2 の変更（MVP 重大変更）である。

### 1.3 入口の結合（紹介・手動）

- `sales_prospects` への insert は `sales_persist_candidate`（service-role、Operational Claude の run の checkpoint からだけ）に限られる。管理画面からの登録はない。
- 事実パックの登録（`sales_create_demo_from_facts`）は「既存の prospect」にだけ使え、prospect の規則（名古屋・業種・連絡元・重複）はそのまま（migration 20261116 の冒頭に明記）。
- したがって紹介や手動で見つけた候補は、今は**台帳の外**（非公開のメモ）にしか置けず、ファネル計測（`sales_funnel_daily`）にも入らない。

### 1.4 業種に依らないもの（そのまま使える）

重複排除（名前＋住所・ドメイン・handle・メール）、DNC、除外リスト（digest 照合）、1 日 5 件・作業キュー 5、送信は人間だけ、送信承認と下書き編集、`sales_prospect_insights`（選んだ理由・改善の仮説、出所 `ingest`/`owner` 付き）、出典付き事実（`sales_sources`）、事実パックとデモの版（`shop_facts_pack_v1`）、ファネル（準備→送信→返信→商談→成約・成約金額）。CMS 側の業種の形（trade profile、`cms-seo-trade-generalization.md`）は、営業側とは別に進んでいる。

## 2. 業種に依らない評価基準（SR-SALES-008 / 009）

原則: **公開頁で読んだ事実だけを採点する**。点は「営業してよいか」ではなく「準備の時間をかける順番」の目安で、営業の可否は今までどおりサーバー側の規則が決める。

| 基準 | 上限 | 採点に使う事実（公開頁で確認） | 使わないもの |
|---|---|---|---|
| A. 本業が続いている | 30 | 創業・開業年の記載（3 年以上 15、1 年以上 8）／所在地の公開 5／営業時間・定休日の公開 5／直近 60 日以内の公開の発信 5 | 口コミの点数・件数から「繁盛」を推す、写真の客数 |
| B. 少人数 | 20 | 人数の記載（5 名以下）または「店主ひとり」「家族で」等の記載 12／1 店舗のみ 8 | 写真に写る人数、規模の印象 |
| C. Web の課題 | 35 | 独立した検索 2 回以上で公式サイトなし 30／既存サイトの観察できる課題 1 件 8（上限 30）、課題 2 件以上で +5 | 「サイトに興味がなさそう」等の推測 |
| D. 紹介・信頼の需要（SR-SALES-009） | 15 | 紹介・取引先との関係を公開している 8／実績・作品が SNS に散在しまとまった置き場がない 7 | 「紹介で食べている」等の推測 |

既存サイトの課題（店のサイトそのもので観察できるもの）: HTTPS でない／スマホで読みにくい（viewport なし・横スクロール）／情報が古い（お知らせ・営業時間・価格の更新停止）／基本情報の欠落／問い合わせ導線がない／リンク切れ・エラー頁／無料ビルダーの広告・仮文言／SNS と食い違う。**既存サイトがあることは減点にしない**。課題が確認できなければ C は 0 点で、「既存サイトに確認できた課題なし」として扱う。

除外（公開頁に書かれている場合だけ）: 営業お断りの記載、チェーン・フランチャイズ、閉店・長期休業。保留（理由は `holdReasons` に出す）: 公式サイトの有無が未確認（unknown、`website_unknown`）、`not_found` だが独立した検索が 2 回未満（`website_not_rechecked`）、本業の継続を示す公開事実が一つもない（`no_public_business_evidence`）、紹介者の話・オーナーの直接確認で「営業お断り」「閉店」が出ている（`non_public_exclusion_signal`。採点には入れないが、公開頁で確かめるまで連絡しない）。判定: 除外 → 保留 → 60 点以上「優先」、35 点以上「検討」、それ未満「低」。 保留は「準備の時間をどこに使うか」の判断で、今の本番が受けるかどうかとは別（例: サイト未確認でも第一者メールがあれば本番は受けるが、評価は保留になる）。

営業年数は「評価日の年 − 開業年」の暦年の差で数える（開業年の記載に月が無いことが多いため）。例: 2023 年 12 月開業でも 2026 年 1 月 1 日の評価では 3 年。

業種の扱い: 基準そのものは業種に依らない。業種（`bakery`・`baked_goods`・`cafe`・`restaurant`・`salon`・`builder`・`automotive`・`other`）は、比較に使う同業サイトの選び方と、CMS の trade profile・デモの構成の選び方にだけ使う。

## 3. 事実と仮説の分離

| 区分 | 例 | 採点 | 置き場所 |
|---|---|---|---|
| 公開事実 | 公式プロフィールの「2015 年開業」、地図頁の所在地 | する | `sales_sources`（出典 URL・種類・確認日時） |
| 紹介者の話・オーナーが直接見たこと | 「紹介者いわく 20 年続いている」 | しない（表示だけ） | 非公開の台帳（公開 Issue には書かない）。公開頁で確かめたら公開事実に移す |
| 仮説（許す） | 「施工事例を種類別にまとめると比べやすい可能性」「頁構成を同業の型に合わせると問い合わせ導線が短くなる可能性」 | しない | `sales_prospect_insights` の `improvement_hypothesis`（300 字、連絡先・URL 不可） |
| 推測（禁止） | 収入・売上・利益・お金・資金・経営状況・客の多少、意欲・やる気・関心の有無、忙しさ・暇・時間や手が回らない、Web・IT が苦手・疎い・不慣れ | — | **記録しない**。営業文にも出さない |

助言モジュールは禁止の推測をキーワードで弾くが、これは**ベストエフォート**であり、言い換えをすべて捕まえることはできない。仮説はすべて、使う前に人が読んで確かめる（モジュールを通ったことは「推測でない」ことの保証にならない）。

「本業が忙しい・制作の手間を避けたい事業者」（SR-SALES-006）は**訴求の仮説**であって、個々の店の事実ではない。個々の店について「忙しそう」「やる気がない」とは書かず、店側から聞いた言葉だけを商談の記録に残す。

## 4. 紹介・手動で見つけた候補

- 発見の経路を `origin`（`discovery`／`manual`／`referral`）として記録する。経路で点を変えない（紹介だから高く採点する、をしない）。
- 紹介: 紹介者の話は採点せず、公開頁で確かめた事実だけを採点に入れる。**今のチャネル規則（MVP_SPEC §3.2、1 日 5 件・第一者メール・Instagram 条件）の外で連絡すること——紹介者を通した連絡も含む——は MVP 重大変更であり、オーナーの個別承認が要る**（段階 4-5）。承認があるまで（段階 3-2・4-5 の前）は、紹介の候補に連絡するのは、同じ店が通常の発見の実行（Operational Claude）にも入り、その規則・送信承認・1 日 5 件の枠を通った場合だけ。手で直接連絡しない。それ以外は評価と記録に留める。DNC・除外リスト・重複排除は同じものを使う。
  （期限つきの例外: `docs/MVP_SPEC.md` §7.1「試行の例外 DEMO-2026-12」の 2 件だけは、その 8 の手動の手順で連絡してよい。ほかの候補には広げない）
- 台帳の DNC（恒久。試行の例外の失効・rollback の後も残す）: システムの外で連絡して断られた店（例: 試行の例外 DEMO-2026-12 で断った店）は、非公開の台帳に DNC として記録する。本番の DNC か除外リストに移せるまで、その店に連絡する前（通常の探索の下書きを送る前を含む）に、オーナーが台帳と照合する。一致すれば送らず、行があれば管理画面で DNC にする。
- 手動: オーナーが見つけた店も、公開頁で事実を確かめてから同じ評価にかける。
- 台帳: 今は入口がないので、当面（段階 1）は非公開の台帳に、架空化しない実データとして記録する（公開リポジトリには入れない）。段階 3 で台帳（`sales_prospects`）に手動登録の入口を足す（承認が要る）。
- 段階 1 の間は候補がシステムの外にあるので、サーバーの DNC・除外リスト・重複排除が働かない。**連絡の前に、オーナーが管理画面の営業不要（DNC）と除外リスト、既存の prospect を手で照合する**（店名・住所・ドメイン・Instagram の handle・メール）。照合した日時を非公開の台帳に残す。

## 5. デモは 1 案＋同業の実在優良サイトとの比較（SR-SALES-001）

- 店舗専用の自作デモは**原則 1 案**。複数案を作らない（準備工数を抑え、選ばせる負担もなくす）。既存の成功例・研究成果は残す。
- 比較材料: 同業の実在する優良サイト 2〜3 件の**情報構造**（頁の構成、商品・サービスの分類、問い合わせ導線、実績の見せ方）を、出典付きで並べる。文章・画像・コード・固有のデザイン表現は複製しない（SR-SALES-005/007）。参考サイト名は公開リポジトリに書かない。
- 既存サイトのある店: 公開頁で確認した課題の一覧と、改善後の情報構造を並べる（デモがなくても示せる）。
- 初回ヒアリングは目的・情報構造・掲載方針・更新範囲だけを決め、商品一覧・素材は後日回収（SR-SALES-002）。

## 6. デモあり／なしの比較設計

目的: デモを作る準備の時間が、返信・商談・成約に見合うかを確かめる。単一事例から市場全体を断定しない。

| 項目 | 内容 |
|---|---|
| 群 | A: デモ 1 案＋比較材料　B: 比較材料（同業サイトの情報構造・既存サイトの課題一覧）だけ |
| 割り付け | 候補を台帳に登録した時点で、候補の key と研究ごとの salt から決める（`assignComparisonArm`。点数・店の印象で選ばない）。オーナーが群を変えたら、その事実と理由を記録して分析で分ける |
| 対象 | 評価が「優先」「検討」の候補だけ（除外・保留は入れない）。紹介と発見は分けて集計する |
| 指標（店ごと） | 準備時間（調査・比較材料・デモ制作、分）、送信、返信（種類別）、商談、成約・成約金額、納品工数（契約後の制作・修正時間）、失注・返信なしの理由（分かる範囲で、推測しない） |
| 既存の計測の再利用 | 送信・返信・商談・成約・金額は `sales_funnel_daily`／`sales_metrics` の列をそのまま使う。足すのは「群」「準備時間」「納品工数」「経路」だけ |
| 判断の目安 | 各群 10 件程度までは「傾向の記録」に留め、採否を決めない。成約あたりの総工数（準備＋納品）と、商談率を主に見る |
| 公開 | 公開 Issue には匿名化した集計と気づきだけを書く（Issue #422 の継続記録の方針） |

## 7. 契約前の制作工数を減らす方法

1. デモは 1 案に固定し、比較材料（同業の情報構造・既存サイトの課題）で補う（§5）。
2. 比較材料は業種ごとに一度作った「情報構造の型」（CMS の trade profile と同じ単位）を使い回し、店ごとに差し替えるのは事実と課題一覧だけにする。
3. 事実パック（`shop_facts_pack_v1`）を先に作り、デモ・営業文・比較材料で同じ事実を使う（二度調べない）。
4. 「保留」の候補には時間をかけない（未確認の事実の一覧 `toVerify` だけ確かめる）。
5. 詳細な商品一覧・写真は契約後に回収する（SR-SALES-002）。
6. 群 B（デモなし）で反応が同程度なら、デモは商談後に作る運用へ寄せる（§6 の結果しだい）。

## 8. 変更の一覧（段階と承認）

凡例: 承認「済」= 今回の事前承認の範囲（読むだけの調査・文書・架空データの実装・テスト・feature branch）。「通常（レビュー＋CI）」= オーナーの個別承認は要らず、`docs/AI_WORKFLOW.md` のレビュー・CI・Protected Scope の通常の条件で develop へ入れられる（挙動を変えないもの）。「要」= オーナーの個別承認が要る。

### 段階 0（済。この branch）

| # | 変更 | 承認 |
|---|---|---|
| 0-1 | この設計文書 | 済 |
| 0-2 | 助言用の評価モジュール `lib/sales/targeting/cross-trade-evaluator.ts`＋架空データのテスト（本番に繋がない。今の ingest が受けるかを `checkTarget`・`decideChannel` で報告） | 済 |

### 段階 1（運用。コード・DB を変えない）

| # | 変更 | 承認 |
|---|---|---|
| 1-1 | 非公開の台帳に、経路・群・準備時間・納品工数・評価結果・仮説を記録する様式（公開リポジトリには様式だけ、実データは置かない） | 様式は済、実運用の開始はオーナー |
| 1-2 | 比較材料の型（業種ごとの情報構造の要約）を架空・匿名で用意 | 済（架空・匿名の範囲） |
| 1-3 | 今の対象（名古屋・3 業種）の候補に、評価モジュールを手で当てて順番づけ（助言だけ） | 済（ローカル・助言） |

### 段階 2（コード。DB を変えない。develop まで）

| # | 変更 | 承認 |
|---|---|---|
| 2-1 | 業種の定義を 1 か所にまとめる: `TRADE_REGISTRY`（key・表示名・英名・デモの描き方・CMS profile・design 既定）を作り、`CATEGORY_LABEL`・`metrics.ts`・`CATEGORY_EN`・`TodayCard`・`evidence.ts`・`design-agent/defaults.ts` をそこから引く。**有効な業種は今の 3 つのまま** | 通常（レビュー＋CI）。挙動は不変 |
| 2-2 | 「名古屋市」の表示（`info.ts`・`TodayCard`・署名 `messages.ts`・公開デモの枠 `DemoFrame.tsx:37`・`VersionShareFrame.tsx:31`）と既定件名（`draft.ts`・`lib/admin/followup.ts:8`）を設定から引く。値は今のまま | 同上 |
| 2-3 | デモの描き方を業種名と切り離す: 新しい業種は既存の「事実パック＋版のデモ」（DEV-196）だけで表示し、`bakery_v1` 等の React テンプレートは今の 3 業種に残す | 同上 |
| 2-4 | `run-prompt.test.ts` に、業種の一覧が registry と一致することの検査を**足す**（prompt の本文は変えない）。既存の文言固定の検査（`toContain`）は削らず弱めない（テストの無効化・品質基準の引き下げは Protected Scope、`docs/AI_WORKFLOW.md` §7） | 同上 |
| 2-5 | ingest の任意項目 `insights` に、評価の要約（点数・課題の種類）を足すか検討（既存の 300 字の仮説欄で足りるなら足さない） | 要 |

### 段階 3（DB migration。ローカル→Staging→Production の順にそれぞれ承認）

| # | 変更 | 承認 |
|---|---|---|
| 3-1 | `sales_prospects.category` と `sales_demos.template` の check を、業種の参照表（`sales_trades`、有効フラグ付き）への外部キーに置き換える。既存の 3 業種を初期行にし、**新業種は無効で入れる**。`sales_persist_candidate`・事実パックの関数（`p.category \|\| '_v1'`）を参照表に合わせて定義し直す | **要（DB migration、MVP 重大変更）**。ローカル・Staging・Production で別々 |
| 3-2 | 手動・紹介の登録入口: 管理者だけが呼べる `sales_register_manual_prospect`（重複排除・DNC・除外リスト・出典の規則は同じ、`origin` 列を追加、1 日 5 件の上限の扱いは別枠か同枠かをオーナーが決める） | **要（DB migration・新しい書き込み経路・RLS 確認）** |
| 3-3 | 比較の記録: `sales_outreaches` か別表に `comparison_arm`・`prep_minutes`・`delivery_minutes` を追加し、ファネルの view に群の列を足す | **要（DB migration）** |
| 3-4 | 名古屋の制約（`sales_prospects_nagoya`）を地域の参照表に置き換える | **要（DB migration、地域の拡大はオーナー決定）** |

### 段階 4（営業規則と本番の切替）

| # | 変更 | 承認 |
|---|---|---|
| 4-1 | 既存サイトあり・メールなしの店への営業（`site_without_email` を変える、Instagram 条件・送信時の再検査・却下の記憶の見直し） | **要（MVP_SPEC §3.2 の変更＝MVP 重大変更）** |
| 4-2 | prompt（RUN_PROMPT §1・§3）に新業種・「既存サイトの課題」の確認手順を足す。段階 3 の DB が先に本番にないと、提出は全部拒否される | **要（本番 prompt の切替）** |
| 4-3 | 参照表で新業種を有効にする（Production） | **要（Production の切替）** |
| 4-4 | 送信文の分岐（新規サイトの提案／既存サイトの改善提案）。署名（`messages.ts`）・公開デモの枠（`DemoFrame.tsx:37`・`VersionShareFrame.tsx:31`）の「名古屋の小さなお店」と既定件名（`draft.ts`・`lib/admin/followup.ts:8`）を業種横断の言い方にするかは、SR-SALES-006 の位置づけの検証結果しだい | **要（送信文の変更、MVP_SPEC §4）** |
| 4-5 | 今のチャネル規則の外での連絡（紹介者を通した連絡を含む）を認める経路と、その上限・DNC・記録の規則 | **要（MVP 重大変更）** |

順番の理由: prompt（4-2）だけを先に変えると、L2〜L4 が全部拒否するので何も起きない（実害はないが成果もない）。DB（3-1）だけを先に当てても、無効フラグで入口は閉じたままにできる。だから「registry（2-1）→ 参照表を無効で（3-1）→ 手動入口（3-2）→ 規則と prompt と有効化（4-x）」の順にする。

## 9. 売上・利益への寄与（見込み、断定しない）

- 対象の母数: 3 業種×名古屋に限ると候補の母数が小さく、1 日 5 件の枠が埋まらない日が出る（prompt §1「枠を埋めるために条件を緩めない」）。紹介・手動と業種横断で、**同じ 5 件の枠を、評価の高い候補で埋められる**。
- 紹介経路（SR-SALES-009）: 紹介先への説明・実績提示の頁は、デザインより「信頼の材料」の需要で、コールドより返信・商談の率が高い可能性がある（§6 で経路別に測る）。
- 工数: デモ 1 案固定と比較材料の型の再利用で、1 件あたりの契約前工数を下げる。デモなし群が同程度に反応すれば、契約前の制作をさらに減らせる。成約あたりの総工数（準備＋納品）を下げることが利益に直接効く。
- いずれも単一事例からの仮説で、§6 の比較で確かめてから採否を決める。

## 10. 助言モジュールの使い方（段階 0-2）

`evaluateCandidate(input)` は純粋関数で、入出力だけ。入力は候補の key・業種・経路・事実（出所付き）・仮説・評価日。出力は判定（除外／保留／優先／検討／低）・点数と基準ごとの内訳・根拠の事実 id・除外理由・保留の理由（`holdReasons`）・確かめるべき事実・既存サイトの課題・採点しない文脈・仮説・進め方（§5）・**今の ingest が受けるか**（受けない理由: `unsupported_category`・`outside_nagoya`・`site_without_email`・`no_manual_entry_path` 等）。収入・意欲等の推測を含む仮説（キーワード照合のベストエフォート。人の確認を置き換えない）、連絡先や URL を含む仮説は捨てて警告にする。`assignComparisonArm(key, salt)` は §6 の群の割り付け（`salt:key` の SHA-256 から決める。引数は key と salt だけで、評価の結果には依らない）。テスト: `tests/unit/sales/cross-trade-evaluator.test.ts`（架空店・example.com のみ）。
