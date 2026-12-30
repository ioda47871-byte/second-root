# 案件台帳を実案件で使う手順（P0-C）

- 位置づけ: [`case-ledger-spec.md`](../design/case-ledger-spec.md)（以下「仕様」、PR #426・#427 で develop に入った）を、**最初の実案件で毎日使う**ための運用の手順。お客様の名前は書かない。最初の実案件は「**実案件 A**」、その案件のための別の Claude のプロジェクト（セッション）は「**実案件 A の専用プロジェクト**」と呼ぶ。
- 作成: 2026-12-01。CLI の動きは、origin/develop `bfa9afb7` の `scripts/case-ledger/cli.ts` を**架空の案件で、使い捨ての置き場（scratchpad）で**動かして確かめた（表の「確かめた」の列）。本物の置き場 `~/second-root-business/` には書いていない。
- 実行者の自動判定（§2.1）は、別の枝 `feature/case-ledger-actor-auto`（head `96d75e95`、**未マージ・オーナーの判断待ち**）の仕様 §4.5 に基づく。マージの前と後で違う所は印を付けた。
- **この文書は承認ではない**。決めるのはオーナー（§0 の表）。お客様のデータを公開の repo（`second-root`）に置くことは、どの選択肢でもしない。

## 0. 要点

1. 正本は非公開の置き場 `~/second-root-business/cases/<案件ID>/case.json`（利用者 `sr-designgen`、0700/0600）。repo には何も置かない。Excel は見る用と「新しい行を足す」入力口。
2. **実行者は自動判定を推奨する**（`feature/case-ledger-actor-auto`）。Claude のセッションは Claude Code が入れる `CLAUDECODE`／`CLAUDE_CODE_ENTRYPOINT` で見分けられ、実行者は claude に固定、`--by owner` は `OWNER_CLAIM_FROM_CLAUDE_SESSION` で拒否される。オーナーだけの操作（金額・入金・契約・お客様の承認・`--accept-edits`・`terms`・契約以降の段階）は**本物の端末**で案件IDと金額の打ち直しが要る。**設定の変更は要らない**が、**マージはオーナーの判断待ち**。それまでは Claude が毎回 `--by claude` を付ける（Claude は `--by owner` を名乗らない）。`SR_LEDGER_ACTOR` を Claude の設定やシェルの profile に入れることは**しない**。
3. オーナーの決めごとは、オーナーが**自分の WSL の端末**から `sudo -u sr-designgen -H bash -lc '…'` の形で打つ（§1.2。この形はまだレビュー中）。
4. 週に 1 回（月曜）Claude が `validate`・`aggregate`・`export-csv` を動かし、先週の時間と案件の状態を**チャットだけで**オーナーに報告する（Issue・PR には出さない）。
5. バックアップは**暗号化した週 1 回の写しを、同期されない Windows のフォルダへ**（案 B2）を推奨。暗号の合言葉はオーナーだけが持つ。決めるのはオーナー（§4）。
6. 実案件 A の専用プロジェクトとの受け渡しは、**(a) 同じ利用者・同じ非公開の置き場を CLI で使う**を推奨（危険を受け入れた上で）。専用プロジェクトがクラウドのセッションで WSL に届かないときだけ (b) の束を使う（§5）。

### オーナーが決めること・承認が要ること

| # | 何を | 既定（この文書の推奨） | 区分 |
|---|---|---|---|
| D1 | 実案件 A の案件を開くのは誰か | オーナーが雛形の「案件」シートに書いて `import-new`（店名をコマンドの行・シェルの履歴・チャットに出さない、§3.1） | オーナーの決定 |
| D2 | 実行者の自動判定（`feature/case-ledger-actor-auto`）をマージするか | マージする（設定の変更なしに、Claude のセッションを claude に固定し、オーナーだけの操作に端末での確認を足す） | **オーナーの判断（マージの承認）**。それまでは Claude の `--by claude` の付け忘れに頼る |
| D3 | バックアップの方式・頻度・暗号 | B2（週 1 回＋大きな出来事の後、gpg の共通鍵で暗号化、同期されない Windows のフォルダへ） | オーナーの決定 |
| D4 | 専用プロジェクトとの受け渡し | (a)（危険を受け入れるか。案件ごとに CLI で分けたいなら `--root` で置き場を分ける） | オーナーの決定。(c) を選ぶなら**新しい非公開 repo の作成の承認** |
| D5 | Excel の受け渡しの道（WSL ⇔ Windows） | オーナーが `sudo cp` で同期されない `C:\sr-ledger\` へ写し、取り込みが通ったら Windows の写しを消す（§3.5）。最初の 1 回で確かめる | オーナーの作業 |
| D6 | CLI を動かす checkout を固定するか | 固定する（§1.3。worktree の作成・`npm ci`・更新は Claude） | Claude の作業 |

## 1. 前提

### 1.1 置き場と、誰が触れるか

```
~/second-root-business/          利用者 sr-designgen、0700（SR_BUSINESS_ROOT か --root で変更可）
  cases/<案件ID>/case.json       正本（0600）
  cases/<案件ID>/case.xlsx       作り直されるブック（見る用・新しい行の入力口）
  cases/<案件ID>/files/          非公開の根拠（領収書・メモ・署名済みの PDF・写真）
  templates/case-ledger-template.xlsx
  exports/*.csv                  全案件の CSV（生成、一方向）
  inbox/                         Windows から戻したブック（0700、Claude が最初に 1 回だけ作る）
```

- Claude（Remote Control の jail の中の `sr-designgen`）は置き場を読み書きできる。Windows のドライブ（`/mnt/c`）には届かない（[`design-wsl-autonomy.md`](design-wsl-autonomy.md) の「できないこと」）。
- 置き場は git の作業ツリーの中・`$HOME` そのもの・`~/sr-runs/` の下を CLI が拒否する（仕様 §3）。
- 2026-12-01 時点の置き場: 空の雛形と、架空の案件 `CASEF-202612-001` だけ（実案件は 0 件）。`inbox/` はまだ無い。

### 1.2 オーナーがコマンドを打つ形

- オーナーは**自分の WSL の端末**（Ubuntu、自分の WSL の利用者）で、`sr-designgen` として CLI を動かす。`sudo` は端末をそのまま渡すので、オーナーだけの操作の打ち直し（§2.1）ができる。`sudo` は環境変数を消すので `--by owner` を必ず書く。
- `sudo` が消す環境変数には `CLAUDECODE`（Claude のセッションの印）も含まれる。それでも安全なのは、jail の中の Claude が `sudo` を使えない（`sr-designgen` に sudo を与えていない、[`design-wsl-autonomy.md`](design-wsl-autonomy.md)）からで、この形を打てるのは sudo を持つオーナーだけ、という前提に立っている。
- `admin.sh run` は**使わない**: 端末が無い（`systemd-run --pipe`）ので、端末での確認が `OWNER_CONFIRMATION_NEEDS_TTY` で止まる。
- この形は jail の外で `sr-designgen` の bash を短く動かす。**レビュー中**（非公開の Excel の試験の手順書と同じ形）。レビューの結果で変わったら、この節を直す。
- 形（全部 1 行。`…` の所だけ各節の 1 行をそのまま使う）:

  ```bash
  sudo -u sr-designgen -H bash -lc 'cd /home/sr-designgen/work/sr-ledger-cli && npx tsx scripts/case-ledger/cli.ts … --by owner'
  ```

- 店名・人名・金額を**コマンドの行に書かない**（シェルの履歴に残る）。店名は雛形の「案件」シートに、金額は Excel の行に書いて取り込む。

### 1.3 CLI を動かす checkout（D6）

- 主の checkout `~/work/second-root` は作業で枝が変わるので、**台帳専用の worktree を固定する**: `~/work/sr-ledger-cli`、`origin/develop` から（Claude が作る）。
- 作った直後に依存を入れる: 実機の resource preflight（[`wsl-resource-preflight.md`](wsl-resource-preflight.md)、`scripts/ops/wsl-resource-preflight.sh`）の後に、その worktree で `npm ci`。
- 更新（Claude）: 週の集計（§3.6）の前に `origin/develop` を取り、台帳のコード（`lib/case-ledger/`・`scripts/case-ledger/`・`package-lock.json`）が変わっていれば worktree を新しい `origin/develop` に合わせ、`package-lock.json` が変わっていれば preflight の後に `npm ci`、最後に `validate`。**オーナーの取り込みの最中には更新しない**（オーナーに「台帳の CLI を更新します」と伝えてから）。自動判定（D2）がマージされたら、この更新で入る。
- 以下、Claude の側のコマンドの `L` は `cd ~/work/sr-ledger-cli && npx tsx scripts/case-ledger/cli.ts` の略。

## 2. 誰がどのコマンドを動かすか

### 2.1 実行者（actor）

| | 自動判定のマージ前（今の develop） | マージ後（`feature/case-ledger-actor-auto`、仕様 §4.5） |
|---|---|---|
| Claude のセッション | Claude が毎回 `--by claude` を付ける。付け忘れると使い方の誤り（終了コード 2）で何も書かない | 自動で claude。`--by` は不要（付けてもよい）。`--by owner`・`SR_LEDGER_ACTOR=owner` は `OWNER_CLAIM_FROM_CLAUDE_SESSION` で拒否 |
| オーナーの端末 | `--by owner`（§1.2 の形） | 同じ。加えてオーナーだけの操作では案件IDと金額をひとつずつ打ち直す（本物の端末が要る） |
| 限界 | 自己申告。見張りであって認証ではない | 環境変数は外せ、疑似端末は作れる。**認証ではない**。本当の守りはオーナーが取り込みの結果と `imports[]` を見ること |

- Claude は、チャットで頼まれても `--by owner` を名乗らない。
- `SR_LEDGER_ACTOR` は**どこにも設定しない**（Claude の設定にも、シェルの profile にも）。設定してあると `--by` と食い違ったときに `ACTOR_CONFLICT` になり、Claude のセッションで `owner` なら `OWNER_CLAIM_FROM_CLAUDE_SESSION` になる（§7）。

### 2.2 コマンドの表

| コマンド | Claude | オーナー | 確かめた |
|---|---|---|---|
| `import-new`（雛形から案件を開く） | Claude 自身が書いたブックだけ取り込む（オーナーが書いた雛形はオーナーが取り込む） | **推奨**（D1） | — |
| `new`（コマンドで案件を開く） | できる（店名がチャット・コマンドに出る） | できる（店名が履歴に出る）→ `import-new` を推奨 | Claude の `new` は通る |
| `terms --add/--remove`（公開の学びに出さない語） | **できない**（`TERMS_BY_CLAUDE_ACTOR`） | オーナーだけ。語はシェルの履歴に残るので、最初の語は §3.1 の雛形で入れ、`terms` は後から足す・外すときだけ使う | 仕様 §4.1 |
| `add time`（作業時間） | 自分の AI の時間（`ai_pool`・`ai_runs` 必須）、オーナーが伝えた時間、お客様待ち | できる | 通る |
| `add expense`（経費） | **領収書のファイルがあるときだけ**（`receipt_ref`、無ければ `EXPENSE_WITHOUT_RECEIPT`） | できる（領収書なしは注意だけ） | Claude の領収書なしは拒否、オーナーは注意で通る |
| `add hearing`（ヒアリング） | お客様の言葉を**未確定**で（`status=unconfirmed`・`source=customer_words`・`evidence_ref`）。予算・契約条件・お客様の希望の話題でも、**お客様自身の言葉の未確定の記録**はできる。止まるのは Claude の下書き（`source=claude_draft`）をその話題で出すこと（`AI_PROPOSES_RESERVED_TOPIC`） | **確定の行**（`status=confirmed`・`decided_by`・`decided_on`） | Claude の確定は `CONFIRMED_BY_CLAUDE_ACTOR` で拒否 |
| `add material`（素材） | 依頼・受領の記録 | **確認済み**（`verified`）はオーナーだけ | 仕様 §4.2 |
| `add change`（仕様変更） | 提案の記録 | **承認**はオーナー | 仕様 §4.2 |
| `add doc`（見積・契約・請求の状態） | 状態の記録。期日（`due_on`）か名目（`label`、着手金など）を Claude が入れるときだけ `doc_ref` が要る | **金額**はオーナーだけ | 仕様 §4.2 |
| `add payment`（入金） | **できない** | オーナーだけ | 仕様 §4.4 |
| `stage`（段階） | lead・meeting・proposal・production・invoiced・delivered（delivered は契約の全額の入金が済んでから） | contracted・paid・closed・lost・cancelled はオーナーだけ | Claude の contracted は `STAGE_BY_CLAUDE_ACTOR` で拒否 |
| `to-xlsx`・`validate`・`aggregate`・`export-csv`・`learnings` | できる（読む・作り直す） | できる | 通る |
| `from-xlsx --dry-run` | できる（形の誤りを先に見つける。オーナーの行は拒否と出るのが正しい） | できる | — |
| `from-xlsx`（ブックの取り込み） | Claude 自身が書いたブックだけ取り込む（中身は普通の行: 作業時間・経費・未確定のヒアリングなど） | オーナーが書いたブックは**オーナー**が取り込む（記録者を正しく残すため） | — |
| `from-xlsx --accept-edits` | **できない** | オーナーだけ | 仕様 §4.4 |
| `pool --month`（営業プール） | できる | できる | 通る |

- 出力の扱い: `aggregate`・`learnings`・`export-csv` の出力を `~/work/` の下（repo・worktree）へリダイレクトしない。置き場の中か画面だけ。

## 3. 日々の手順

### 3.1 案件を始める（雛形の「案件」シートと `import-new`）

1. **Claude**: `L template` で空の雛形を置き場に作り（ある場合は省略）、`inbox/` が無ければ `mkdir -m 0700 /home/sr-designgen/second-root-business/inbox` で作る（`sr-designgen` として 1 回だけ）。
2. **オーナー**（同期されない作業用のフォルダ `C:\sr-ledger\` を最初に 1 回作り、右クリックで OneDrive などの雲の印が無いことを確かめる）。自分の WSL の端末で 1 行:

   ```bash
   sudo cp /home/sr-designgen/second-root-business/templates/case-ledger-template.xlsx /mnt/c/sr-ledger/new-case.xlsx
   ```

3. **オーナー**（Excel）: `C:\sr-ledger\new-case.xlsx` を開き、「案件」シートに案件の名前（店名を含めてよい）・匿名のラベル（例 `P2612-a`。店名・Issue 番号に見えるものは拒否）・業種 `auto`・開いた日・`private_terms`（店名・その一部・人の名前・地名、1 語以上必須、`;` で区切る）を書く。保存して **Excel を閉じる**。
4. **オーナー**: 置き場の受け口へ 1 行で戻す。

   ```bash
   sudo install -o sr-designgen -g sr-designgen -m 0600 /mnt/c/sr-ledger/new-case.xlsx /home/sr-designgen/second-root-business/inbox/new-case.xlsx
   ```

5. **オーナー**: 1 行で案件を作る。

   ```bash
   sudo -u sr-designgen -H bash -lc 'cd /home/sr-designgen/work/sr-ledger-cli && npx tsx scripts/case-ledger/cli.ts import-new --in /home/sr-designgen/second-root-business/inbox/new-case.xlsx --by owner'
   ```

   `ok import-new CASE-202612-001 …` が出たら、案件IDだけを Claude に伝える（案件IDには店名が入らない）。
6. **オーナー**: Windows の `C:\sr-ledger\new-case.xlsx` を削除し、ごみ箱も空にする。
7. **Claude**: `L to-xlsx --case CASE-202612-001` でブックを作り、`L validate --case CASE-202612-001` が `ok` であることを確かめる。根拠の置き場 `cases/<案件ID>/files/` の下に `notes/`・`mail/`・`docs/`・`receipts/` を作る（0700）。

### 3.2 作業時間を記録する（毎日、その日のうちに）

- **2 軸で 1 行**: 種類（owner_bound オーナーの拘束／ai_processing AI の処理／customer_wait お客様待ち）× 目的（sales／case_production／first_time_rnd／reusable_asset／waiting）。工程は S1〜S7・D1〜D10・OTHER（仕様 §4.3）。
- **Claude の時間**: Claude はセッションの終わりに、その日の自分の処理を記録する:

  ```bash
  L add time --case CASE-202612-001 date=2026-12-03 minutes=30 kind=ai_processing purpose=case_production stage=D1 actor=claude basis=measured ai_pool=claude_subscription ai_runs=1 "started_at=2026-12-03 13:00" "ended_at=2026-12-03 13:30" --by claude
  ```

  Codex・画像の生成は `actor=codex`、`ai_pool=chatgpt_subscription` と回数。時計（`started_at`・`ended_at`）を付けないと `MEASURED_WITHOUT_CLOCK` の注意（止まらない）。
- **オーナーの時間**: オーナーがチャットで「今日 10:00〜10:45 にお客様と電話（営業）」と伝えれば Claude が記録してよい（記録者は claude、時間の持ち主は `actor=owner`）。または Excel の「作業時間」のシートの一番下に書いて §3.5 で取り込む。
- **お客様待ち**: 素材や返事を待っている暦の時間。`kind=customer_wait purpose=waiting actor=customer`、たいてい `basis=estimated`。
- Claude の作業をオーナーが見ていた時間は、別の行で `owner_bound`（AI の行と重なってよい。軸が違うので二重に数えない）。

### 3.3 経費を記録する

1. 領収書（写真・PDF）を `cases/<案件ID>/files/receipts/` に置く（オーナーが §3.5 と同じ `sudo install` の形で置くか、Claude が渡されたファイルを置く）。
2. **Claude**（領収書があるとき）:

   ```bash
   L add expense --case CASE-202612-001 date=2026-12-03 amount_jpy=1650 category=travel paid_by=second_root reimbursable=false basis=measured receipt_ref=files/receipts/2026-12-03-train.pdf --by claude
   ```

   `receipt_ref` のファイルが無いと `EVIDENCE_FILE_MISSING`。
3. 領収書が無いもの、お客様が払ったもの（`paid_by=customer`、費用には入らないが記録する）は、オーナーが Excel に書いて §3.5 で。

### 3.3.1 見積・契約・請求・入金の金額（オーナー、自分の端末で）

金額を数字で書くのは見積の 1 回だけ。後は前の書類から取る（仕様 §4.6）。どの行でも、出てきた金額を見て打ち直す確認はある。ID は、前の行を足した時に出る番号に替える。

```bash
L add doc --case CASE-202612-001 kind=quote status=accepted issued_on=2026-12-05 amount_jpy_tax_included=30000 --by owner
L add doc --case CASE-202612-001 kind=contract status=signed issued_on=2026-12-08 amount_jpy_tax_included=same:D-0001 --by owner
L add doc --case CASE-202612-001 kind=invoice status=sent label=着手金 issued_on=2026-12-08 amount_jpy_tax_included=half:D-0002 --by owner
L add doc --case CASE-202612-001 kind=invoice status=sent label=残金 issued_on=2026-12-25 amount_jpy_tax_included=rest:D-0002 --by owner
L add payment --case CASE-202612-001 invoice_id=D-0003 received_on=2026-12-10 amount_jpy=unpaid method=bank_transfer --by owner
```

### 3.4 ヒアリング

- **前**: Claude が質問の一覧を作る（台帳の外のメモ。項目は `pages`・`content`・`design_taste`・`menu_or_services`・`hours_access`・`photos`・`domain`・`cms`・`seo`・`schedule`）。予算・契約条件・お客様の希望は**オーナーが聞く**（Claude はこの話題で提案の下書きを作らない）。
- **中**: オーナーが聞く。お客様の言葉をできるだけそのままメモする（録音するならお客様の同意を取る）。
- **後**:
  1. オーナーのメモ（または文字起こし）を `cases/<案件ID>/files/notes/2026-12-03-hearing.md` に置く。
  2. **Claude** がメモから、お客様の言葉を 1 項目 1 行の**未確定**で記録する（予算・希望の話題でも、お客様の言葉の記録ならよい）:

     ```bash
     L add hearing --case CASE-202612-001 recorded_on=2026-12-03 topic=pages "statement=施工実績を一番上に出したい" status=unconfirmed source=customer_words evidence_ref=files/notes/2026-12-03-hearing.md --by claude
     ```

  3. **オーナー**が、確かにそう決まったものだけを**確定の行**として足す（Excel の「ヒアリング」シートに `status=confirmed`・`decided_by=customer`・`decided_on` を書いて §3.5）。前の未確定の行は書き換えず、新しい行で置き換える（`superseded_by`）。
  4. 制作側の提案は `status=producer_proposal`。Claude の下書きは `source=claude_draft` で、確定にはできない。

### 3.5 Excel から取り込む

前提: ブックは `sr-designgen` の置き場（0700）にあり、Windows の利用者からは直接開けない見込み。Claude は Windows のドライブに届かない。だから **オーナーが `sudo cp` で同期されない `C:\sr-ledger\` に写す**（D5）。「ドキュメント」「デスクトップ」は OneDrive に同期されることがあるので使わない。この道は**まだ確かめていない**（仕様 §11）ので、最初の 1 回を試験にする（§6）。

1. **Claude**: `L to-xlsx --case CASE-202612-001`（最新のブックを作る）。
2. **オーナー**（WSL の端末、1 行）:

   ```bash
   sudo cp /home/sr-designgen/second-root-business/cases/CASE-202612-001/case.xlsx /mnt/c/sr-ledger/CASE-202612-001.xlsx
   ```

3. **オーナー**（Excel）: 開いて、各シートの**一番下の空いた行**に書く。行IDの列は**空のまま**。既にある行は直さない（直すときは 7）。保存して **Excel を閉じる**。
4. **オーナー**（1 行）:

   ```bash
   sudo install -o sr-designgen -g sr-designgen -m 0600 /mnt/c/sr-ledger/CASE-202612-001.xlsx /home/sr-designgen/second-root-business/inbox/CASE-202612-001.xlsx
   ```

5. **Claude**: 形の確認だけ `L from-xlsx --case CASE-202612-001 --in /home/sr-designgen/second-root-business/inbox/CASE-202612-001.xlsx --dry-run --by claude`。日付や選択肢の誤りがあればオーナーに行番号を伝える（オーナーの決めごとの行は `…_BY_CLAUDE_ACTOR` で拒否と出るが、それは正しい）。
6. **オーナー**（1 行。オーナーだけの行があれば、自動判定のマージ後は画面の一覧を見て案件IDと金額を打ち直す）:

   ```bash
   sudo -u sr-designgen -H bash -lc 'cd /home/sr-designgen/work/sr-ledger-cli && npx tsx scripts/case-ledger/cli.ts from-xlsx --case CASE-202612-001 --in /home/sr-designgen/second-root-business/inbox/CASE-202612-001.xlsx --by owner'
   ```

   `ok from-xlsx … time_entries+3 …` が出れば完了。台帳がブックを作り直す。
7. 既存の行を直したいとき: 1・2 で**新しい**ブックを写し、その行を直して 4 で戻し、次の 1 行をオーナーが打つ（古いブックからは `STALE_WORKBOOK` で止まる）:

   ```bash
   sudo -u sr-designgen -H bash -lc 'cd /home/sr-designgen/work/sr-ledger-cli && npx tsx scripts/case-ledger/cli.ts from-xlsx --case CASE-202612-001 --in /home/sr-designgen/second-root-business/inbox/CASE-202612-001.xlsx --accept-edits --by owner'
   ```

8. 拒否されたら、何も書かれていない（全部か無しか）。メッセージの `NOT_IMPORTED@シート:行` と次の手順に従う（仕様 §5）。Windows の写しは直すまで残してよい。
9. **取り込みが通ったら、Windows の `C:\sr-ledger\CASE-202612-001.xlsx` を削除し、ごみ箱も空にする**（暗号化していない写しを Windows に残さない）。次に書くときは 1 からやり直す。

### 3.6 週の集計（毎週月曜、Claude）

1. §1.3 の更新の確認。(a′)（§5）を選んでいれば、以下の 2〜6 を既定の置き場と、`--root /home/sr-designgen/second-root-business-case-a` を付けた (a′) の置き場の**両方**で行う（全案件の数は 2 つを足す。時間あたりは足した合計から計算し直す）。
2. `L validate`（全案件）。`INVALID` があればオーナーに伝える。`OPEN_CASE_STALE`（60 日を超えて段階の変化なし）も伝える。
3. `L aggregate --json`（全案件）と `L aggregate --case <ID> --json`（動いている案件ごと）。出力は画面で読むだけ（`~/work/` の下に保存しない）。
4. `L export-csv` → 置き場の `exports/time_entries.csv` から、先週（月〜日）の行を日付で絞って、種類 × 目的の分を足す（今の CLI の `aggregate` には期間の指定が無い。`--from/--to` を足すのは別の小さな PR の候補）。
5. オーナーへの報告（**チャットだけ**。Issue・PR・公開の文書に出さない）: 案件ID・匿名のラベル・段階、先週のオーナーの時間（営業／制作／研究開発／資産）、AI の時間と回数（利用枠ごと）、お客様待ち、未確定のヒアリングの数、権利が未確認の素材の数、注意（`HOURS_INCLUDE_ESTIMATES` など）。店名・金額の細部は書かない（金額はオーナーが自分で `aggregate` を見る）。
6. 公開してよい学び: `L learnings` の出力を**オーナーが読んでから**、Issue に貼るかを決める（仕様 §7）。

### 3.7 段階・書類・入金

- 段階: Claude が `lead → meeting → proposal`、`production → invoiced`、オーナーが paid を記録した後に `delivered` を `L stage --case CASE-202612-001 --to meeting --on 2026-12-05 --by claude` で。**contracted・paid・closed・lost・cancelled はオーナー**（例、1 行）:

  ```bash
  sudo -u sr-designgen -H bash -lc 'cd /home/sr-designgen/work/sr-ledger-cli && npx tsx scripts/case-ledger/cli.ts stage --case CASE-202612-001 --to contracted --on 2026-12-10 --by owner'
  ```

- 書類: 見積・契約・請求の**状態**だけ（条件の文面は `files/docs/` の非公開の書類）。金額はオーナーが Excel の「書類」シートに書いて §3.5 で（金額をコマンドの行に書かない）。
- 入金: オーナーだけ。Excel の「入金」シートに書いて §3.5 で。
- 営業プール: 案件にならなかった候補への営業の時間は、その月の `CASE-POOL-YYYYMM` に（`L pool --month 2026-12 --by claude` で作る）。

## 4. バックアップ

失うと困るのは `cases/`（正本と根拠のファイル）。`exports/` と `case.xlsx` は作り直せる。中身はお客様の名前・連絡・契約・入金を含むので、**暗号化しない写しを置き場の外に置かない**。

| 案 | どこへ | 頻度 | 暗号 | 利点 | 危険・手間 |
|---|---|---|---|---|---|
| B1 | WSL の中だけ（置き場の中に日付つきの tar） | 毎日 | 不要（同じ 0700 の中） | 手間ゼロ、Claude が作れる | **WSL の仮想ディスクが壊れる・消えると全部失う**。単独では不可 |
| **B2（推奨）** | 同期されない Windows のフォルダ `C:\sr-backup\`（「ドキュメント」は OneDrive に同期されることがあるので使わない） | 週 1 回（月曜の集計の後）＋ 契約・入金・納品の直後 | **する**: gpg の共通鍵（AES256）。合言葉はオーナーのパスワード管理アプリだけ | WSL が壊れても戻せる。費用ゼロ。外部のサービスに出ない | オーナーが週 1 回 1 行を打つ。PC そのものが壊れると失う（B3 か B4 と組み合わせる） |
| B3 | B2 の暗号化した写しを、オーナーのクラウドのフォルダ（OneDrive など）にも | B2 と同じ | B2 のまま（暗号化した物だけを出す） | PC が壊れても戻せる | 外部のサービスに置く（暗号化していても）。どのサービスかはオーナーが決める |
| B4 | 外付けの USB のドライブ | 月 1 回 | する（B2 と同じ物を写す） | ネットに出ない | 置き忘れ・紛失。手間 |
| B5 | 非公開の Git の repo（§5 の (c)） | 書くたび | GitHub の非公開（at-rest は GitHub 任せ） | 履歴が残る | 新しい repo の作成の承認、お客様のデータを第三者のサービスに置く判断。推奨しない |

**推奨: B2 ＋ B3（または B4）**。手順の案（Claude が 1・2、オーナーが 3〜5）:

1. Claude: 週の集計の後、置き場の中に tar を作る（暗号化していない tar は置き場の 0700 の中だけ）。

   ```bash
   tar -C /home/sr-designgen -czf /home/sr-designgen/second-root-business/backup-2026-12-07.tar.gz second-root-business/cases second-root-business/templates
   ```

   (a′)（§5）を選んでいれば、(a′) の置き場も同じ tar に入れる:

   ```bash
   tar -C /home/sr-designgen -czf /home/sr-designgen/second-root-business/backup-2026-12-07.tar.gz second-root-business/cases second-root-business/templates second-root-business-case-a/cases
   ```

2. Claude: `sha256sum` の値とファイル名をオーナーに伝える。
3. オーナー（WSL の端末、1 行。`C:\sr-backup\` は最初に作り、同期の印が無いことを確かめる）。合言葉はその場で 2 回入れる。`--no-symkey-cache` で合言葉を gpg の agent に残さない。Claude は合言葉を知らない:

   ```bash
   sudo gpg --no-symkey-cache --symmetric --cipher-algo AES256 --output /mnt/c/sr-backup/sr-business-2026-12-07.tar.gz.gpg /home/sr-designgen/second-root-business/backup-2026-12-07.tar.gz
   ```

4. オーナー: 暗号化できたかをその場で確かめる（1 行。合言葉を入れると、tar の中のファイルの一覧が出る）:

   ```bash
   sudo gpg --no-symkey-cache -d /mnt/c/sr-backup/sr-business-2026-12-07.tar.gz.gpg | tar -tzf -
   ```

5. 置き場の中の**暗号化していない tar は週ごとに増える**。何世代残すか・誰が片付けるかをオーナーが決める（Claude はファイルを消さない）。
6. 戻せるかの確かめ（月 1 回、オーナー）: 4 と同じ 1 行を、B3 か B4 の写しで行う。

- 決めること（D3）: 方式（B2 の他に B3 か B4 か）、頻度、合言葉の保管、世代の数、置き場の中の tar の片付け。
- WSL の `gpg` は入っている（2026-12-01 に確認）。`age`・`7z`・`zip` は入っていない。

## 5. 実案件 A の専用プロジェクトとの受け渡し

前提: 実案件 A の専用プロジェクトは、実案件 A の制作のための別の Claude のプロジェクト（セッション）。台帳の時間・ヒアリング・素材の記録をそこからも付けたい。**どの案でも、お客様のデータを公開の `second-root` repo に置かない**。

| 案 | 中身 | 利点 | 危険 | 承認 |
|---|---|---|---|---|
| **(a) 同じ利用者・同じ非公開の置き場を CLI で**（推奨） | 専用プロジェクトのセッションも jail の中の `sr-designgen` で動かし、台帳専用の worktree（§1.3）の CLI で同じ `~/second-root-business/` を読み書きする | 正本が 1 つ。ロック（`CASE_LOCKED`）と版（`REVISION_CONFLICT`）が同時の書き込みを守る。写しが増えない。実行者の見張り（自動判定のマージ後は自動）がそのまま効く | ① 専用プロジェクトが**全ての案件を読める**。「自分の案件だけ」は規則で、**強制されない**。② 利用者が同じなので、**GitHub への push の資格情報**（`sr-designgen` の git の credential helper）も、**他の非公開の置き場**（`~/second-root-trial/` など）も同じように使える。③ 専用プロジェクトが自分の repo に `case.json` を写してしまう（CLI は git の作業ツリーへの書き出しを拒否するが、手で `cp` すれば入る）。④ 専用プロジェクトがクラウドのセッションなら WSL に届かず使えない | オーナーの決定（D4）。設定の変更は無し |
| (a′) (a) ＋ `--root` で置き場を分ける | 実案件 A だけの置き場（例 `~/second-root-business-case-a/`）を作り、専用プロジェクトは常に `--root` でそこだけを使う | **`--root` を付けたときだけ分かれる**: 付けたコマンドの `validate`・`aggregate`・`export-csv` は別の置き場の案件を見ない。付け忘れると既定の置き場（全案件）を触る | OS の上では同じ利用者なので、ファイルとしては読める（②③は残る）。全案件の集計が 2 つの置き場に分かれる（週の集計で両方を見る） | オーナーの決定 |
| (b) 書き出し・取り込みの束（JSON とファイル、sha256 の目録）をオーナーが運ぶ | 置き場から案件 1 つ分（`case.json`・`files/`）と `manifest.json`（各ファイルの sha256）を束にし、オーナーが専用プロジェクトの環境へ運ぶ。戻すときも束で | 案件 1 つだけを渡せる。資格情報・他の置き場は渡らない。環境が別（クラウド）でも使える | ① **正本が 2 つになる**: 両方で書くと食い違い、今の CLI には束を合わせる機能が無い（取り込みは Excel の新しい行だけ）。② 束が運ぶ途中で残る（暗号化と片付けが要る）。③ 束を作る・確かめる機能は**まだ無い**（`tar` と `sha256sum` の手作業か、小さな機能の追加） | オーナーの決定。運ぶのはオーナー。クラウドの環境にお客様のデータを置く判断もオーナー |
| (c) 業務データ用の非公開の Git の repo | 置き場を非公開の repo にし、両方のプロジェクトが clone する | 履歴・差分（JSON は 1 行ずつ）、どこからでも使える | ① **新しい repo の作成**と、お客様のデータを GitHub（第三者）に置く判断。② 置き場が git の作業ツリーになると、**今の CLI が置き場として拒否する**（`ROOT_FORBIDDEN_*`）ので CLI の変更が要る。③ 公開の repo と取り違えて push する危険。④ 両方の clone で書くと git の衝突（ロックが効かない） | **新しい非公開 repo の作成の承認**、CLI の変更の承認。推奨しない |
| (d) 無し（専用プロジェクトが自分の写しを持つ） | 専用プロジェクトが独自のメモ・表で時間などを付ける | 準備ゼロ | ① 同じ数字を 2 か所に打つ（仕様 §2 が避けたこと）。② 1 件あたりの時間と利益の実測が台帳に残らない。③ 見張り（確定・金額・入金を AI が埋めない）が効かない。④ 写しの置き場が repo の中になる危険 | 承認は要らないが推奨しない |

**推奨: (a)**（案件ごとに CLI の上で分けたいなら (a′)）。理由: 正本が 1 つのまま、ロック・版・実行者の見張りがそのまま効き、お客様のデータが WSL の非公開の置き場から出ない。危険 ①②（全案件・資格情報・他の置き場が見える）は、専用プロジェクトも同じオーナーの Second Root の作業で、今の Second Root の Claude と同じ範囲の権限なので、**オーナーが受け入れるなら**許容できる。受け入れないなら、別の Linux の利用者を作る（セキュリティの境界の変更で、別の承認）か (b)。

(a) の決まり（専用プロジェクトの最初の指示に入れる）:

1. 台帳は `~/work/sr-ledger-cli` の CLI だけで触る。`case.json` を直接書き換えない。自動判定のマージ前は **`--by claude` を必ず付ける**。
2. 台帳の中身（`case.json`・ブック・CSV・`files/`）を、専用プロジェクトの repo・`~/work/` の下・Issue・PR・チャットの添付に**写さない**。専用プロジェクトの repo が非公開でも同じ。
3. 使ってよいのは自分の案件IDだけ（`--case CASE-202612-001`）。全案件の `aggregate`・`export-csv` を作らない（週の集計は Second Root 側の Claude が行う）。(a′) なら下の「(a′) の決まり」。
4. 店名を書いてよいのは非公開の置き場の中だけ。公開に出す名前は匿名のラベル。
5. `~/second-root-trial/` など台帳以外の非公開の置き場を読まない。
6. 専用プロジェクトがクラウドのセッションで WSL に届かないと分かったら、(b) に切り替える前にオーナーに聞く（束の機能は無く、正本が 2 つになるため）。

(a′) の決まり（(a′) を選んだときだけ）:

1. (a′) の置き場（例 `/home/sr-designgen/second-root-business-case-a`）の案件に触る**全てのコマンドに `--root` を明示する**。オーナーのコマンド（§1.2 の形）も、Claude のコマンド（専用プロジェクトも Second Root 側も）も同じ。例（オーナー、1 行）:

   ```bash
   sudo -u sr-designgen -H bash -lc 'cd /home/sr-designgen/work/sr-ledger-cli && npx tsx scripts/case-ledger/cli.ts validate --root /home/sr-designgen/second-root-business-case-a --by owner'
   ```

2. `--root` を付け忘れると、既定の置き場 `~/second-root-business/` を触る（分かれるのは付けたときだけ）。置き場は最初に Claude が `L init --root /home/sr-designgen/second-root-business-case-a` で作る（0700）。
3. 専用プロジェクトのセッションに `SR_BUSINESS_ROOT` を設定して付け忘れを防ぐことは、**セッションの設定の変更**なので、オーナーの承認が要る（この文書では設定しない。既定は毎回の `--root`）。
4. 週の集計（§3.6）とバックアップ（§4）は、既定の置き場と (a′) の置き場の**両方**を対象にする。

## 6. 最初の 1 週間の確かめ（実案件 A の前に、架空の案件で）

| ☐ | 確かめること | 誰 |
|---|---|---|
| ☐ | 台帳専用の worktree を作り、preflight の後に `npm ci`、`L validate` が通る | Claude |
| ☐ | `inbox/` を `mkdir -m 0700` で作る | Claude |
| ☐ | `C:\sr-ledger\` と `C:\sr-backup\` を作り、同期されないことを確かめる | オーナー |
| ☐ | §3.5 の Excel の往復を架空の案件 `CASEF-202612-001` で 1 回（`sudo cp` → Excel で 1 行足す → 保存 → `sudo install` → `--dry-run` → オーナーの取り込み → Windows の写しの削除）。本物の Excel で開けるか・保存したブックを読めるか（仕様 §11 の未確認） | オーナー ＋ Claude |
| ☐ | オーナーの `sudo -u sr-designgen -H bash -lc '…' --by owner` の形が通る（自動判定のマージ後は、端末での打ち直しが出ること） | オーナー |
| ☐ | バックアップ（§4 の 1〜4）を 1 回 | Claude ＋ オーナー |
| ☐ | 上が通ったら、実案件 A を §3.1 で開く | オーナー |

## 7. 困ったとき

| 出たもの | 意味 | すること |
|---|---|---|
| `usage: … give --by owner\|claude`（終了コード 2） | 実行者が無い（自動判定のマージ前、または sudo で環境が消えた） | Claude は `--by claude`、オーナーは `--by owner` を付けて打ち直す |
| `ACTOR_CONFLICT` | `--by` と環境変数 `SR_LEDGER_ACTOR` が食い違う | `SR_LEDGER_ACTOR` がどこかに設定されている。どこで設定されたかを確かめ、外す（この運用では設定しない）。外すまでは `--by` と同じ値にしない限り何も書けない |
| `OWNER_CLAIM_FROM_CLAUDE_SESSION` | Claude のセッションの中で `--by owner` か `SR_LEDGER_ACTOR=owner` を使った（自動判定のマージ後） | 正しく止まっている。その操作はオーナーが自分の WSL の端末で §1.2 の形で打つ |
| `OWNER_CONFIRMATION_NEEDS_TTY` | オーナーだけの操作を端末なしで打った（`admin.sh run` など） | §1.2 の `sudo -u sr-designgen -H bash -lc '…'` の形で、自分の端末から打つ |
| `OWNER_CONFIRMATION_MISMATCH`／`OWNER_CONFIRMATION_ABORTED` | 打ち直しが違う／入力を途中でやめた | 何も書かれていない。画面の一覧を見て打ち直す |
| `…_BY_CLAUDE_ACTOR` | Claude がオーナーだけの操作をしようとした | 正しく止まっている。オーナーが行う |
| `CASE_LOCKED` | 他の処理が同じ案件を書いている、または落ちた処理のロックが残った | 少し待つ。残っているなら、`ps -p <pid>` で持ち主が動いていないことを確かめ、オーナーに確認してからロックのファイルを片付ける（仕様 §8。Claude は自分で消さない） |
| `STALE_WORKBOOK`・`NOT_IMPORTED@…` | 古いブックで既存の行を直した／取り込めない行がある | §3.5 の 7・8 |
| 終了コード 3 | 保存できたがブックを作り直していない | `L to-xlsx --case …` をもう一度 |

## 8. してはいけないこと（まとめ）

- お客様のデータ（案件名・店名・人名・連絡先・金額・契約・写真）を公開の repo・Issue・PR・公開の文書に書かない。公開してよいのは `learnings` の出力を**オーナーが読んだもの**だけ。
- 店名・金額をコマンドの行に書かない（シェルの履歴に残る）。
- Claude が `--by owner` を名乗らない。オーナーの決めごとを Claude が埋めない。
- `SR_LEDGER_ACTOR` を Claude の設定にもシェルの profile にも入れない。
- 暗号化していない写しを置き場（0700）の外に残さない。Windows の写しは取り込みの後に消す。同期されるフォルダ（「ドキュメント」など）に写さない。
- 置き場のファイルを Claude が消さない。
- `aggregate`・`learnings`・`export-csv` の出力を `~/work/` の下に保存しない。
