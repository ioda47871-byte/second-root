# ヒアリングの仕組み（P0-A）と、回答から作る制作仕様（P0-B）

- 位置づけ: 2026-11-30 のオーナー方針（見込み客 → ヒアリング → 仕様 → 素材 → 制作 → 納品 → 請求 → 入金 → 利益 を標準にする）のうち、**ヒアリング → 仕様**の部分。`cms-seo-trade-generalization.md` §9 の「ヒアリングの結果（事実）→ 制作仕様」を、コードとして最初に形にしたもの。
- 範囲: **自動車（コーティング・フィルム・板金塗装）**を通しで作り、2026-12-27 に**パン屋・焼菓子店・カフェ**を足した（§6.1）。ほかの業種は足す場所（§6）だけを用意した。どの業種も、実案件ではまだ使っていない。
- 事前承認の範囲: 架空のデータとローカルのコード、テスト、feature ブランチへの push。**承認されていないもの**: 実案件での利用の開始、お客様への送付、価格・契約条件の決定。この文書は承認でも約束でもない。
- 実装: `lib/hearing/`（schema・engine・spec・documents・wording・store・banks）、中立のファイル部品 `lib/private-store/fs.ts`、台帳の関所つきの API `appendHearingRows`（`lib/case-ledger/store.ts`）、CLI `scripts/hearing/cli.ts`、テスト `tests/unit/hearing/`（架空の案件 `CASEF-202612-001` だけ）。
- 正本の研究: `docs/design/info-structure-research/README.md`・`automotive.md`（質問の【初回】／【後日の回収】、構成案、CMS の collection）。

## 0. 結論（5 行）

1. **質問は宣言的なデータ**（`lib/hearing/banks/*.ts`、`satisfies BankPack` の型と zod の検査）。全業種の共通の質問 + 業種の質問 + 分岐の条件 + 生成の規則 + サイトマップの節点を、コードではなくデータで持つ。業種を足すのはデータ 1 つと登録 1 行。
2. **回答は案件台帳の隣**（`~/second-root-business/cases/<案件ID>/notes/hearing.json`、0600）。案件台帳の案件ID・状態（confirmed／producer_proposal／unconfirmed = 確定・提案・未確認）・実行者と**オーナーの関所**（Claude Code のセッションでは実行者は claude、オーナーの書き込みはすべてオーナーの端末で、お客様の決定は案件IDの打ち直し）・置き場の守り（git の作業ツリーと `~/sr-runs` の拒否）を**そのまま使う**。ファイルの書き込みは中立の部品 `lib/private-store/fs.ts`（0700/0600、一時ファイル → rename、ロック。`case.json` は拒否）。`sync-ledger` は台帳の関所つきの API `appendHearingRows` だけを通して、台帳のヒアリングの表に 1 回答 1 行の**派生の行**を写し、確定・提案・未確認の数は台帳の集計に一本化する。
3. **回答は追記だけ**。直すときは前の回答を `replaces` で指す新しい回答を足すので、どの質問も履歴が残る。1 問ずつ保存するので、途中で止めても `next` で続きから聞ける。
4. **生成する仕様の全項目に印**: 【確定】（お客様かオーナーが決めた回答だけ）／【提案】（生成した項目はすべてこれ。AI の生成物は決して確定にならない）／【未確認】（未回答・未定・未確認の回答）。価格・契約条件・お客様の希望を AI は決めず、生成もしない。
5. 初回の商談で使う**質問シート**（Markdown、印刷用）を `sheet` で出せる。初回は「目的・情報構造・掲載方針・更新範囲」だけ（SR-SALES-002）で、数値・一覧・写真は後日の回収に回す。

## 1. 流れ

```
営業台帳の候補 ─→ 案件台帳 new（CASE-YYYYMM-NNN、trade=auto）
                    │
   質問シート（sheet）を印刷 → 初回の商談で書き込む
                    │
   hearing start → answer / edit（1 問ずつ保存。next で次の質問、status で進み具合）
                    │       ↑ 分岐: 回答で次の質問が変わる
                    │
   後日の回収（店の事実・素材）→ answer
                    │
   generate-spec → spec.json / spec.md（10 の節、全項目に印）
   request-message → request-message.md（お客様あての下書き。送るのはオーナー）
   sync-ledger → 案件台帳のヒアリングの表（確定・提案・未確認の数）
                    │
   （次の段）仕様 → trade profile → CMS の設定（cms-seo-trade-generalization.md §9）
```

| 段 | 誰が | 何を |
|---|---|---|
| 初回の商談 | オーナー（Claude は同席しない） | 質問シートに印とお客様の言葉。決まったものに「決定」、決まらないものに「未定」 |
| 入力 | オーナー（`--by owner`）または Claude（`--by claude`） | オーナーは「確定」を入れられる。Claude はお客様の言葉を「未確認」として書き写すだけ（確定は入れられない） |
| 読み合わせ | オーナーとお客様 | 未確認の回答をお客様に確かめ、オーナーが `edit --status confirmed --decided-by customer` で確定にする |
| 仕様の生成 | Claude か オーナー | 生成物はすべて【提案】。オーナーが読み、お客様とサイトマップを確認する |
| 素材の依頼 | オーナーが送る | 下書きの宛名・署名をオーナーが入れて送る。Claude はお客様に連絡しない |

## 2. 質問（自動車で通したもの）

| 区分 | 初回 | 後日の回収 |
|---|---|---|
| 目的 | 目的（複数）、来てほしいお客様、公開時期の希望、今のサイトの有無 →（ある）残すもの →（ある・SNS）困っていること | 今のサイトの契約者 |
| 情報構造 | 連絡の手段、LINE 公式アカウント（ない／ある／作りたい／分からない）→ LINE で受けたいこと →（作りたい）作り方（お店の名義）、紹介する作業 → 分類の軸（コーティング系: グレード・新車中古・範囲・車格／板金: 症状・部位・保険）、写真での見積もり相談 | LINE の ID（ある のとき） |
| 掲載方針 | 価格の見せ方（事例ごとなら実績の金額の欄とつなぐ）（一覧／範囲／項目ごと／事例ごと／決まり方だけ／触れない）→ 税の表記・価格の分け方、住所の公開範囲、スタッフの写真、お客様の声、保険の説明（板金）、代車（板金・整備）、実績に載せる欄、お客様の車の写真 →（同意を取る）同意の取り方・ナンバーの扱い | 商品名・グレードの違い・保険の説明の中身・代車の条件・保証・支払い・引き取り・予約の決まり |
| 更新範囲 | 更新する人 →（お店）更新したいもの・頻度、施工写真の量、実績を足す人 | 更新の画面を使う人の数と役割 |
| 素材 | — | ロゴ |

- 退役（2026-12-01）: 「一番力を入れたい作業」（選択肢を選んだ作業に絞れない）、「紹介したい設備」（作業場・設備の写真の依頼と重なる）。ID は消さない。
- 研究の示唆（`automotive.md` §12 ①〜⑦）と対応: ① 分類の軸、② 価格の出し方と税、③ 実績の欄と同意、④ 保険・代車・保証・支払い（後日）、⑤ 連絡の手段と写真の見積もり、⑥ 誰が実績を足すか、⑦ 商品名・写真（後日）。
- **質問にしないもの**: 価格の金額、制作の料金、契約の条件。お店の価格は「見せ方」だけを聞き、数値は後日にお店の資料から受け取る（生成物は金額を書かない）。
- `reserved`（お客様の希望: 目的・来てほしいお客様・公開時期・困っていること）は、AI が下書き・提案できない（`AI_PROPOSES_RESERVED_TOPIC`）。

## 3. データの形

### 3.1 質問の束（`sr_hearing_bank_v1`、公開の repo）

| 欄 | 中身 |
|---|---|
| `trade`・`label`・`ledger_trade`・`version` | 業種の名前、案件台帳の `trade`（自動車は `auto`。違う案件では始められない）、版 |
| `questions[]` | `id`（`<業種>.<名前>`、一度使った ID の意味を変えない。消さずに `retired`）・`phase`（first_meeting／later_collection）・`area`（purpose／structure／publishing／update／facts／materials）・`topic`（案件台帳のヒアリングの話題）・`kind`（single／multi／text）・`prompt`・`help`・`options[]`・`when`（分岐）・`reserved`・`ask`（お客様向けの言い方。依頼文に使う） |
| `options[]` の印 | `alone`・`goes_with`（一緒には選べない選択肢。§6.1）・`retired`（もう出さないが、保存した記録では有効） |
| `when` | `{q, is}`・`{q, in}`・`{q, has}`・`{q, has_any}`・`{q, answered}`、`all`／`any`／`not` で組む。**前の質問だけ**を指せる（1 回で見える・見えないが決まる） |
| `sitemap[]` | 節点（`id`・`parent`・`title`・`role`・`sections`・`when`）。`each` で「選んだ作業ごとに 1 頁」 |
| `rules[]` | `when` が真なら、頁の節・機能・CMS・写真・資料・タスクに項目を足す。文の中の `{labels:<質問ID>}` は選んだ選択肢の名前になる（自由記述は入らない） |

読み込み時の検査（`validatePack`、テストが全業種を読み込む）: ID の重複・接頭辞、後ろの質問や無い選択肢を指す条件、自由記述の値への条件、**初回の質問が 4 つの区分以外**（`FIRST_MEETING_AREA`）、予算・契約・希望の話題に `reserved` が無い、選択肢の無い選択式、無い頁への節、知らない差し込み、親の無い節点など。

### 3.2 回答の記録（`sr_hearing_v1`、非公開の置き場だけ）

| 欄 | 中身 |
|---|---|
| `case_id`・`fictional`・`trade`・`bank_versions`・`started_on`・`started_by` | 案件台帳の案件ID（台帳の案件が先に必要）。`CASEF-` と `fictional` の一致 |
| `answers[]` | `seq`（1 から連番）・`question_id`・`value`（選択の値／値の配列／お客様の言葉／`null` = 未定）・`status`（confirmed／producer_proposal／unconfirmed）・`source`（customer_words／owner_note／claude_draft）・`decided_by`（customer／owner）・`decided_on`・`note`・`evidence_ref`・`recorded_by`（実行者から付く）・`recorded_at`・`replaces`（直した回答の seq）・`reason`（直した理由、必須） |
| `ledger_sync[]` | 台帳に写した回答の seq と台帳の行ID（H-0001…） |
| `revision`・`updated_at` | 版（古い読み込みからの書き込みは `REVISION_CONFLICT`） |

規則（`checkRecord`。台帳の `check.ts` と同じ名前の印を含む）: 確定には決めた人と日付（`CONFIRMED_WITHOUT_DECIDER`）、AI の下書きは確定にならない（`AI_DRAFT_CONFIRMED`）、確定を Claude が記録しない（`CONFIRMED_BY_CLAUDE`）、未確認に決めた人を書かない（`DECIDER_ON_OPEN_ITEM`）、未定（null）は必ず未確認（`UNDECIDED_NOT_UNCONFIRMED`）、選択肢に無い値（`VALUE_OPTION_UNKNOWN`）、直しは最新の回答を指し理由を書く（`EDIT_MUST_REPLACE_LATEST`・`EDIT_WITHOUT_REASON`）、お客様の希望の質問に提案を入れない（`RESERVED_NOT_PROPOSAL`）、Claude がオーナーのメモを名乗らない（`OWNER_NOTE_BY_CLAUDE`）、提案をお客様の言葉として入れない（`PROPOSAL_AS_CUSTOMER_WORDS`）、決めた日が記録した日より後にならない（`DECIDED_AFTER_RECORDED`）。分岐で今は聞かない質問には答えられない（`QUESTION_HIDDEN`）。

実行者（`--by owner|claude` か `SR_LEDGER_ACTOR`、既定なし。Claude Code のセッション（`CLAUDECODE` など）では claude に固定し、owner を名乗ると `OWNER_CLAIM_FROM_CLAUDE_SESSION`）が claude のとき拒否: 確定の回答（`CONFIRMED_BY_CLAUDE_ACTOR`）、**確定の回答の書き換え**（`REPLACE_CONFIRMED_BY_CLAUDE_ACTOR`、人が決めたことは人が直す）。owner が `claude_draft` を名乗るのも拒否。

オーナーの関所（案件台帳 §4.5 と同じ `ActorOpts`・`makeOwnerGate`）: オーナーの書き込み（start・answer・edit・generate-spec・request-message・sync-ledger）は**すべて**関所を通る。CLI の関所は本物の端末（stdin と stdout が TTY）を求め、普通の回答では何も聞かない。お客様が決めた確定の回答（`decided_by customer`）と、確定の回答を直す edit は `customer_approval` として**案件IDの打ち直し**を求める。関所なしのオーナーの書き込みはライブラリでも拒否（`OWNER_GATE_REQUIRED`）。テストは明示した信頼の関所を渡す。どれも認証ではなく正直な間違いを止める見張りで、オーナーの目が本当の歯止め。

### 3.3 置き場

```
~/second-root-business/cases/<案件ID>/
  case.json             案件台帳（先に必要）
  notes/hearing.json    0600  回答（追記だけ、履歴つき）
  spec.json / spec.md   0600  生成した制作仕様
  request-message.md    0600  生成した素材の依頼文（下書き）
```

公開の repo に置くのは、質問の束・スキーマ・生成のコード・架空の回答（`tests/unit/hearing/fixtures/`）・テストだけ。実案件の回答は repo にも Issue にも書かない。

### 3.4 分岐の決まり方

- 質問を束の順に見て、条件は「**見えている**前の質問の回答」だけで判定する。親が見えなくなると、その下の枝も全部見えなくなる（**親が見えないとき、子の条件は親の古い回答を見ない**。たとえば「今のサイト: ある → 残すもの」で、今のサイトを「ない」に直すと、残すものの回答があっても、残すものを条件にする質問はすべて見えなくなる）。
- 退役した質問（`retired`）は見えない質問と同じ扱いで、それを条件にする質問は古い回答があっても見えない。束の検査はその依存を注意（`RETIRED_DEPENDENCY`）として出す。
- 親の回答を直して見えなくなった質問の回答は、記録に**残し**（`inactive`）、仕様には使わない。`status` に出る。台帳への写しでは、その質問の行を「分岐で対象外」の閉じる行で置き換える。
- 親をもう一度直して質問が**戻ってきた**とき、古い回答は「分岐で戻った回答」（`revived`）として扱い、仕様では【未確認】にして §8 に載せる。もう一度答える（edit）と外れる。台帳への写しでは、閉じる行を「分岐で戻った回答。再確認が要る」の未確認の行（`ledger_sync[].kind = reopened`）で置き換える。
- `next` は、見えていて未回答の質問を、初回 → 後日の回収、束の順で出す。

## 4. 制作仕様（P0-B）

`generate-spec` が `spec.json`（機械用、`sr_hearing_spec_v1`）と `spec.md`（人用）を書く。

| 節 | 中身 | 印 |
|---|---|---|
| 1 ヒアリングの結果 | 見えている質問の全部（初回・後日の回収）。回答・決めた人と日・修正の回数・メモ | 回答の状態のまま（確定／提案／未確認）。未回答と未定は未確認 |
| 2 サイトマップの案 | 節点の木。選んだ作業ごとにサービスの頁 | 提案 |
| 3 必要な頁 | 頁ごとの役割と節（規則で足した節を含む。板金の節は板金の頁だけ、など） | 提案 |
| 11 trade profile への対応 | `ShopProfile.collections`・`addressPrivacy`・`inquiryLinks` の候補（§9 の対応表の鍵だけ）。**未実装の次の段**で、profile にも構造化データにも反映しない | 提案（根拠が未確認なら未確認） |
| 4 必要な機能 | 連絡の入口・電話のリンク・フォーム・LINE のリンク・価格の表示・CMS・写真の見積もりなど | 提案 |
| 5 CMS で管理する項目 | `shop`・`news`・`works`（掲載してよい欄、板金なら part／damageType、日数を出すなら duration） | 提案 |
| 6 必要な写真 | 外観・施工前後・お客様の車（同意のあるものだけ）・作業場など | 提案 |
| 7 必要な資料 | 今のサイトの内容・価格の元の資料・商品のカタログなど | 提案 |
| 8 未確認の事項 | 未回答・未定・未確認の回答 | 未確認 |
| 9 素材の依頼文 | §5 | — |
| 10 制作タスク | 読み合わせ・サイトマップの確認・素材と権利・同意の記録・公開前の検査・納品など | 提案 |

- 件数（M5）: §1 は状態ごと（§8 は §1 の未確認と重なるので数え直さない）、生成した提案は節ごと、冒頭に「お客様に確認が要る項目: N 件」。
- 実績の個別頁は seo-standard.md §11.1 の品質の門を通るものだけ、作業ごとの頁は §2.3 の 4（説明・工程・所要時間・料金の目安・実例写真が揃う作業だけ）。公開前の検査のタスクに門の確認を入れる。
- 生成した項目には `basis`（根拠の質問）と `basis_unconfirmed`（根拠に未確認がある）が付く。Markdown では「（根拠の回答に未確認あり）」と出る。確定の回答から作った項目でも、**生成した時点で提案**である（サイトマップを決めるのはお客様とオーナー）。
- **Identity Lock**: 生成する文は、束の一般的な文と、お客様が選んだ選択肢の名前だけ。自由記述の回答はヒアリングの結果の表にだけ、そのまま出る（テストが、自由記述の目印の語が他の節に出ないことを確かめる）。分からない事実は「（未確認）」と出し、補わない。金額は生成しない（テストで円・万円・￥を確かめる）。
- AI が決めないもの（仕様の冒頭に毎回書く）: 価格（制作の料金・お店の価格の数値）、契約の条件（範囲・日程・支払い）、お客様の希望。

## 5. 素材の依頼文と質問シート

- 依頼文（`request-message`）: 丁寧な日本語、宛名と署名は `{お客様名}`・`{担当者名}` の差し込みのまま（名前を生成しない）。並べるのは、生成した写真・資料のうちお客様向けの言い方（`ask`）があるものと、後日の回収で未回答・未定の事実。人や他の方の車が写る写真は掲載の可否を先に確かめてもらう一文を入れる。
- 依頼文の検査（`lib/hearing/wording.ts`）: 金額（算用数字・漢数字＋円・万、￥）、価格の誘い（無料・無償・タダ・割引・値引・半額・特別価格・キャンペーン・お値打ち）、約束（必ず・確実に・保証します・お約束）、期限（までに・以内・期限・今月中・今週中・最短・納期・N日で／まで）が入っていれば生成を止める（`REQUEST_MESSAGE_FORBIDDEN_WORDING`）。同じ検査を束の全ての `ask` に読み込み時にかける（`ASK_WORDING_*`）。これは見張りで、送る前にオーナーが読む。
- 質問シート（`sheet --trade automotive`）: 初回の質問を区分ごとに番号つきで、選択肢のチェック欄・未定／決定の欄・メモの欄。分岐は「（Q4 が「ある」のとき）」と書く。価格・料金・契約はこのシートで扱わないことを冒頭に書く。`--phase later_collection` で後日の回収の一覧も出せる。お客様のデータは入らない（業種で同じ紙）。

## 6. ほかの業種への広げ方（拡張点）

1. `lib/hearing/banks/<業種>.ts` を**データとして**書く（`satisfies BankPack`）。質問の ID は `<業種>.` で始める。質問・構成案・CMS の collection は `info-structure-research/<業種>.md` の §11（構成案）と §12（示唆の【初回】／【後日の回収】）から取る。
2. `lib/hearing/banks/index.ts` の `TRADE_PACKS` に 1 行足す。
3. engine・仕様の生成・質問シート・CLI は変えない。読み込みの検査と、テストの「登録した全業種が読み込める」が通れば使える。

業種ごとに変わるのは、分類の軸・実績の欄・価格の出し方・連絡の手段（README §0 の 2）で、質問の骨格（目的・情報構造・掲載方針・更新範囲）と共通の質問（`common.*`）は変えない。次の候補と、業種ごとの論点:

| 業種 | 業種の質問の中心（研究の §12 から） | 案件台帳の trade |
|---|---|---|
| 美容 | 人物写真の同意、予約ポータルとの関係、体調の質問 | salon |
| 外構・工務店 | 施主の特定を防ぐ実績の欄、段階別の流れ | builder |
| 飲食（パン屋・焼菓子店・カフェは §6.1 で済み。残りはレストラン） | 営業時間・季節の品・外部予約 | restaurant |
| 専門加工 | 何が作れるか、図面と形式、守秘 | （台帳の trade に無い。足すなら台帳の変更） |

注意: 業種の規則で新しい CMS の欄や collection を出すときは、`cms-seo-trade-generalization.md` §9 のとおり、profile の既にある鍵に対応するものだけを仕様に書き、新しい欄はコードの変更（試験つき）として扱う。

### 6.1 パン屋・焼菓子店・カフェ（`banks/food.ts`、2026-12-27）

- 業種の名前は `bakery`・`sweets`（台帳の trade は `baked_goods`）・`cafe`。1 つのファイルの部品から 3 つの束を作る。
- **骨組みを決めない**: サイトマップの節点を持たず、仕様の先頭に「§0 制作指示」（`lib/hearing/brief.ts`）を書く。中身は、食い違い・足りない必須・お客様の言葉（そのまま引用、印つき）・客の用事（多い順、終わりの条件、要る事実の状態）・店が変える物・使ってよい写真・作らない物・公開頁の枠。押す回数と形は制作担当が書く空欄。§0.3 の引用は、自由記述がヒアリングの結果の表の外に出る唯一の場所（`pack.brief.quotes` に書いた質問だけ。生成した文には混ぜない）。
- 質問の束に足した任意の欄: `must`（必須）・`ranked`／`max`（順番のある複数選択、上限）・`group`／`row`（紙では 1 つの表）・`lines`・`when_text`・`plain`（紙の言い方）。束には `common`（共通の束のうち使わない質問・規則・節点と、必須にする共通の質問）と `brief`。自動車の束はどれも使わず、仕様は前と同じ。
- 規則の節に `conflicts`・`changes`・`photo_use`・`not_to_make` を足した（`brief` のある束だけ）。食い違いは、選択の答えどうしだけを見る。言葉の中の食い違いは人が読む。
- **一緒には選べない選択肢**: 「無い」「載せない」「受けていない」などに `alone`（一緒に付けてよい物があれば `goes_with`）を付ける。ほかの選択肢と両方に印があれば、質問ごとの規則を書かなくても、食い違い（`both_<質問の名前>`）が 1 件出る。回答は拒否しない（保存した記録は有効のまま）。聞き直すまで、その質問の答えからは「作る物」も「作らない物」も出さない。`brief` のある束だけで働く。
- **用事・目的と、それに答える問いの対応表**。左の答えがあるのに、右の問いの答えでは用事が終わらない時に、食い違いを 1 件出す（同じ決め事は 1 件にまとめ、文は「どうするか決める」形）。選択肢を足すと、対応を決めるまで試験（`food.test.ts` の `ERRANDS`・`PURPOSES`）が落ちる。

  | 用事・目的 | 突き合わせる問い |
  |---|---|
  | 今日やっているか | お休みの表 |
  | 場所・車 | 住所、車の案内 |
  | アレルギー | アレルギーの載せ方 |
  | 品・値段 | 値段の表示、品の表 |
  | 予約（席の予約・注文） | 予約の受け方 |
  | パン: まだ残っているか／まとめ買い | 売り切れの表と伝え方／予約の受け方 |
  | 菓子: 贈り物／送ってもらう | 贈り物で載せる物／発送 |
  | カフェ: 席／子ども・ペット／持ち帰り | 席で載せる物（2 つとも）／持ち帰り |
  | 目的: はじめてのお客さま | 住所「載せない」 |
  | 目的: 「来たのに休み・売り切れ」を減らす | お休みの表、売り切れの表と伝え方 |
  | 目的: 同じことを聞かれる電話を減らす | お休みの表 |
  | 目的: 予約や注文を増やす | 予約の受け方（菓子は発送も） |
  | 見ない物: 日持ち（後でもらう必須の事実）、店の考え、そのほか（言葉の答え）、働く人（紙に問いが無いので仕事 `recruit_facts` に出す） | — |
- **店が直せる「1 種類」**（オーナー決定 2026-12-29）: 選択肢は「品の案内（名前・値段・写真・売り切れ）」と「お休み・お知らせ」の 2 つ。選んだ方と、変わる物の表の答えを突き合わせる（両方が変わる・選んだ方に変わる物が無い）。売り切れは「ときどき」も数え、「なくなりしだい終わり」と書くだけなら数えない。前の版の選択肢（売り切れ・値段）は `retired` で、紙と CLI には出ず、保存した記録では有効。
- 紙: `sheet --trade bakery --format html`（`lib/hearing/sheet-html.ts`。A4・書く欄つき・JS なし。変わる物の表は、1 行ごとに「決まり／まだ」。最後の 1 枚は記録する人の控えで、お店に渡さない）。必須の質問が無い業種（自動車）は未対応で、`SHEET_HTML_UNSUPPORTED` で断る。
- 客のスマートフォンで答えるチャット（SR6）との役目: こちらは対面で聞く紙と制作指示書、SR6 は成約後の答え・確認。同じ事を聞く質問は名前と値をそろえ、`intake-prefill` が同じ意味の答えだけを書き出す（`lib/hearing/intake-map.ts`）。意味のちがう物、「載せない」と答えた物、食い違い（§0.1）の元になった答えは、質問ごとの書き分けなしに（`engine.ts` の `unsettledQuestions`）渡さず、「聞き直す」に理由つきで出す。SR6 側の取り込み口はまだ無い。

## 7. CLI

```
npx tsx scripts/hearing/cli.ts trades
npx tsx scripts/hearing/cli.ts sheet --trade automotive [--phase first_meeting|later_collection]  > sheet.md
npx tsx scripts/hearing/cli.ts sheet --trade bakery --format html  > sheet.html   # パン屋・焼菓子店・カフェだけ
npx tsx scripts/hearing/cli.ts intake-prefill --case ID   # 客のチャットへ渡せる答え（JSON。お客様の言葉を含む）
npx tsx scripts/hearing/cli.ts start --case CASE-202612-001 --trade automotive --on 2026-12-05 --by owner
npx tsx scripts/hearing/cli.ts next --case ID [--phase later_collection] [--limit 5]
npx tsx scripts/hearing/cli.ts answer --case ID --q automotive.services --value "coating,板金塗装" \
    --status confirmed --decided-by customer --decided-on 2026-12-05 --by owner
npx tsx scripts/hearing/cli.ts answer --case ID --q common.tax_notation --value 未定 --by owner
npx tsx scripts/hearing/cli.ts edit --case ID --q automotive.photo_estimate --value both --reason "フォームでも受けたい" --by owner
npx tsx scripts/hearing/cli.ts status --case ID [--history common.existing_site] [--json]
npx tsx scripts/hearing/cli.ts generate-spec --case ID --by claude
npx tsx scripts/hearing/cli.ts request-message --case ID --by claude
npx tsx scripts/hearing/cli.ts sync-ledger --case ID --by owner
```

- 置き場は `--root`、`SR_BUSINESS_ROOT`、既定の `~/second-root-business` の順。git の作業ツリーの中・`~/sr-runs` の下・`$HOME` そのものは拒否（台帳と同じ）。
- 値は選択肢の値でも名前でもよい。複数は `,`・`、`・`;` で区切る。`-` か `未定` で未定。
- 終了コード: 0 成功、1 拒否（何も書いていない）、2 使い方の誤り。
- `sync-ledger` を Claude が実行すると、確定の回答は台帳が拒否するので飛ばし、名前を出す（オーナーが実行して写す）。

## 8. 営業・制作・満足・利益への効き

| 対象 | 何が効くか |
|---|---|
| 営業 | 初回の商談が「目的・情報構造・掲載方針・更新範囲」に絞られ、印刷した 1 枚で聞き漏れなく短く終わる。分岐で関係の無い質問を飛ばす。同業のサイトの構造の研究（`info-structure-research/`）から来た質問なので、制作者側から構成を提案する話（SR-SALES-005/007）につながる |
| 制作 | 回答から、サイトマップ・頁・機能・CMS の欄・写真・資料・タスクの**下書き**がすぐに出る。未確認の事項が一覧になり、素材の依頼文の下書きも同時に出るので、「何を待っているか」が分かる。次の段で仕様 → trade profile → CMS の設定へつなぐ入口になる |
| 顧客満足 | お客様が決めたこと（確定）・制作側の提案・まだ決まっていないこと が混ざらず、履歴が残るので「言った・言わない」を防ぐ。同意（お客様の車・スタッフ・お客様の声）を初回に聞き、記録の仕組み（台帳の素材の表）に流す。依頼文は約束・金額を書かない |
| 利益 | 初回の時間を短くし、後日の回収を依頼文 1 通にまとめて往復を減らす。範囲外の作業の持ち出しは、確定の回答と仕様の提案を分けることで見えやすくなる（範囲と費用はオーナーが決める）。台帳への写しで、案件ごとのヒアリングの状態が利益の集計と同じ所に残る |

## 9. 限界と、まだしていないこと

- 共通の質問は、飲食では 9 問をそのまま使えなかった（目的・スタッフ・お客様の声・価格・税・LINE の用途と作り方・更新したいもの・頻度）。飲食の束は `common.omit_questions` で外し、業種の言葉で聞く。
- **実案件ではまだ使っていない**。質問の言い回し・数・初回の長さは、オーナーが実際の商談で 1 回使ってから直す前提。
- 規則は「足す」だけ。答えどうしの食い違いを見るのは飲食の 3 業種（§6.1）で、規則に書いた組と `alone` の印だけ。書いていない組は見つからないので、「食い違いは見つからなかった」は食い違いが無い保証ではない。自動車では検出しない（例外: 価格を事例ごとに出すのに実績の欄に金額が無いときは確認のタスクを出す）。
- 仕様 → trade profile（`ShopProfile`・`SiteSeo`）→ CMS の設定への自動の変換は、まだ作っていない（§1 の次の段）。
- 依頼文の検査は語の一覧による見張りで、言い換えた約束は拾えないことがある。
- `sync-ledger` は台帳の関所つきの API `appendHearingRows` だけを使い、派生の行（`evidence_ref = notes/hearing.json`）を足し、置き換える行の `superseded_by` を設定する。派生の行はブックから直せない（`DERIVED_ROW_EDIT`）し、`add hearing` で作れない（`DERIVED_ROW_VIA_ADD`）。Claude は確定の回答と、オーナーが記録した行の置き換えを飛ばして名前を出す（オーナーが実行する）。
- **`case.json` を書くのは台帳の store だけ**。中立の部品 `lib/private-store/fs.ts`（`ensurePrivateDir`・`atomicWritePrivate`・`withPrivateLock`・`isLedgerCaseFile`・`PrivateStoreError`）は `case.json` とその一時・ロックのファイルを拒否する（`CASE_JSON_RESERVED`）。
- 回答の記録の形を 2026-12-01 に変えた（`ledger_sync[].kind`: mirror／closed／reopened）。kind の無い古いファイルは mirror として読む。
- 台帳の `appendHearingRows` は、入力の `superseded_by` が null であること、文が `［ヒアリング <質問ID>］` で始まることを求め、確定（お客様の決定）の行を置き換えるときは `customer_approval` を求める。ブックからの取り込みは派生の行を新しく足せない（`DERIVED_ROW_VIA_IMPORT`、dry run でも）。
- 一時ファイルは、残った古いもの（シンボリックリンクを含む）を消してから排他的に作る（中立の部品と台帳の store の両方）。`case.json` の判定は NFKC の後に大文字・小文字を区別しない。
- 回答の記録は 3000 件、台帳のヒアリングの表は 500 行が上限。
