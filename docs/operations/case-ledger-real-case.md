# 案件台帳を実案件で使う手順（P0-C）

- 位置づけ: [`case-ledger-spec.md`](../design/case-ledger-spec.md)（以下「仕様」、PR #426・#427 で develop に入った）を、**最初の実案件で毎日使う**ための運用の手順。お客様の名前は書かない。最初の実案件は「**実案件 A**」、その案件のための別の Claude のプロジェクト（セッション）は「**実案件 A の専用プロジェクト**」と呼ぶ。
- 作成: 2026-12-01。CLI の動きは、origin/develop `bfa9afb7` の `scripts/case-ledger/cli.ts` を**架空の案件で、使い捨ての置き場（scratchpad）で**動かして確かめた（下の「確かめた」の印）。本物の置き場 `~/second-root-business/` には書いていない。
- **この文書は承認ではない**。決めるのはオーナー（§0 の表）。お客様のデータを公開の repo（`second-root`）に置くことは、どの選択肢でもしない。

## 0. 要点

1. 正本は非公開の置き場 `~/second-root-business/cases/<案件ID>/case.json`（利用者 `sr-designgen`、0700/0600）。repo には何も置かない。Excel は見る用と「新しい行を足す」入力口。
2. **Claude は常に `--by claude`**。オーナーだけが決めること（確定・承認・金額・入金・素材の確認・契約以降の段階・`private_terms`・`--accept-edits`）は、**オーナーが自分で `--by owner` のコマンドを打つ**。チャットで頼まれても Claude は `--by owner` を名乗らない（仕様 §4.4 の見張りは自己申告なので、ここが崩れると意味がなくなる）。
3. 週に 1 回（月曜）Claude が `validate`・`aggregate`・`export-csv` を動かし、先週の時間と案件の状態を**チャットだけで**オーナーに報告する（Issue・PR には出さない）。
4. バックアップは**暗号化した週 1 回の写しを Windows 側へ**（案 B2）を推奨。暗号の鍵はオーナーだけが持つ。決めるのはオーナー（§4）。
5. 実案件 A の専用プロジェクトとの受け渡しは、**(a) 同じ利用者・同じ非公開の置き場を CLI で使う**を推奨。専用プロジェクトがクラウドのセッションで WSL に届かないときだけ (b) の束を使う（§5）。

### オーナーが決めること・承認が要ること

| # | 何を | 既定（この文書の推奨） | 区分 |
|---|---|---|---|
| D1 | 実案件 A の案件を開く（`new`）のは誰か | オーナー（店名・`private_terms` をチャットに書かずに済む） | オーナーの決定 |
| D2 | Claude のセッションに `SR_LEDGER_ACTOR=claude` を設定するか | 設定する（毎回の `--by claude` の付け忘れを防ぐ）。設定の場所はオーナーが決め、オーナーが行う | **設定の変更（承認が要る）**。この作業では設定していない |
| D3 | バックアップの方式・頻度・暗号 | B2（週 1 回＋大きな出来事の後、gpg の共通鍵で暗号化、Windows 側へ） | オーナーの決定 |
| D4 | 専用プロジェクトとの受け渡し | (a) | オーナーの決定。(c) を選ぶなら**新しい非公開 repo の作成の承認** |
| D5 | Excel の受け渡しの道（WSL ⇔ Windows） | オーナーが `sudo` で写す（§3.5）。最初の 1 回で確かめる | オーナーの作業 |
| D6 | 決まったら、CLI を動かす checkout を固定するか | 固定する（§1.2） | Claude の作業（worktree の作成だけ） |

## 1. 前提

### 1.1 置き場と、誰が触れるか

```
~/second-root-business/          利用者 sr-designgen、0700（SR_BUSINESS_ROOT か --root で変更可）
  cases/<案件ID>/case.json       正本（0600）
  cases/<案件ID>/case.xlsx       作り直されるブック（見る用・新しい行の入力口）
  cases/<案件ID>/files/          非公開の根拠（領収書・メモ・署名済みの PDF・写真）
  templates/case-ledger-template.xlsx
  exports/*.csv                  全案件の CSV（生成、一方向）
```

- Claude（Remote Control の jail の中の `sr-designgen`）は置き場を読み書きできる。Windows のドライブ（`/mnt/c`）には届かない（[`design-wsl-autonomy.md`](design-wsl-autonomy.md) の「できないこと」）。
- オーナーは jail の中のコマンドを `admin.sh run` で動かす（[`design-wsl-autonomy.md`](design-wsl-autonomy.md) §1 の 3。`admin.sh shell` は 2026-11-29 時点で開かないことがあるので `run` の形）。
- 置き場は git の作業ツリーの中・`$HOME` そのもの・`~/sr-runs/` の下を CLI が拒否する（仕様 §3）。だから repo に誤って入ることは CLI の側でも止まる。
- 2026-12-01 時点の置き場: 空の雛形と、架空の案件 `CASEF-202612-001` だけ（実案件は 0 件）。

### 1.2 CLI を動かす checkout

- CLI は develop の `scripts/case-ledger/cli.ts`（#426・#427 の版）を使う。`~/work/second-root`（主の checkout）は作業で枝が変わるので、**台帳専用の worktree を 1 つ固定する**ことを提案する（例 `~/work/sr-ledger-cli`、`origin/develop` から。D6）。
- 以下、コマンドの `L` は次の略:

  ```bash
  cd ~/work/sr-ledger-cli && npx tsx scripts/case-ledger/cli.ts
  ```

- オーナーが打つときの形（PowerShell か WSL の端末から。1 行）:

  ```bash
  sudo bash /root/sr-capture-admin/scripts/sales-design-capture/admin.sh run sr-designgen -- /bin/bash -lc 'cd ~/work/sr-ledger-cli && npx tsx scripts/case-ledger/cli.ts <コマンド> --by owner'
  ```

  これが長いので、オーナーの決めごと（確定・金額など）は **Excel に行を書いて、取り込みだけをこの形で 1 回打つ**のが楽（§3.5）。

## 2. 誰がどのコマンドを動かすか

| コマンド | Claude（`--by claude`） | オーナー（`--by owner`） | 確かめた |
|---|---|---|---|
| `new`（案件を開く） | できる（店名と `private_terms` をオーナーがチャットで渡すことになる） | **推奨**（D1） | Claude の `new` は通る |
| `terms --add/--remove`（公開の学びに出さない語） | **できない**（`TERMS_BY_CLAUDE_ACTOR`） | オーナーだけ | 仕様 §4.1 |
| `add time`（作業時間） | 自分の AI の時間（`ai_pool`・`ai_runs` 必須）、オーナーが伝えた時間、お客様待ち | できる | 通る |
| `add expense`（経費） | **領収書のファイルがあるときだけ**（`receipt_ref`、無ければ `EXPENSE_WITHOUT_RECEIPT`） | できる（領収書なしは注意だけ） | Claude の無い領収書は拒否、オーナーは注意で通る |
| `add hearing`（ヒアリング） | お客様の言葉を**未確定**で（`status=unconfirmed`・`source=customer_words`・`evidence_ref`） | **確定の行**（`status=confirmed`・`decided_by`・`decided_on`） | Claude の確定は `CONFIRMED_BY_CLAUDE_ACTOR` で拒否 |
| `add hearing` の予算・契約条件・お客様の希望 | 下書きしない（`AI_PROPOSES_RESERVED_TOPIC`） | オーナー | 仕様 §4.2 |
| `add material`（素材） | 依頼・受領の記録 | **確認済み**（`verified`）はオーナーだけ | 仕様 §4.2 |
| `add change`（仕様変更） | 提案の記録 | **承認**はオーナー | 仕様 §4.2 |
| `add doc`（見積・契約・請求の状態） | 状態の記録（`doc_ref` が要る） | **金額**はオーナーだけ | 仕様 §4.2 |
| `add payment`（入金） | **できない** | オーナーだけ | 仕様 §4.4 |
| `stage`（段階） | lead・meeting・proposal・production・delivered・invoiced | contracted・paid・closed・lost・cancelled はオーナーだけ | Claude の contracted は `STAGE_BY_CLAUDE_ACTOR` で拒否 |
| `to-xlsx`・`validate`・`aggregate`・`export-csv`・`learnings` | できる（読む・作り直す） | できる | 通る |
| `from-xlsx --dry-run` | できる（形の誤りを先に見つける。オーナーの行は「拒否」と出るのが正しい） | できる | — |
| `from-xlsx`（オーナーが書いたブック） | **しない**（オーナーの行の記録者が claude になってしまう） | オーナー | — |
| `from-xlsx --accept-edits` | **できない** | オーナーだけ | 仕様 §4.4 |
| `pool --month`（営業プール） | できる | できる | 通る |

## 3. 日々の手順

### 3.1 案件を始める

1. **オーナー**: 案件の名前（店名を含めてよい、非公開）・匿名のラベル（例 `P2612-a`。店名・Issue 番号に見えるものは拒否）・`private_terms`（店名・その一部・人の名前・地名。1 語以上必須）を決める。
2. **オーナー**が §1.2 の形で打つ:

   ```bash
   … cli.ts new --title "<案件名>" --pseudonym P2612-a --trade auto --opened 2026-12-03 --private-terms "<店名>;<店名の一部>;<人名>" [--csv-ref <非公開 CSV の行>] --by owner
   ```

   出力の `ok new CASE-202612-001 …` の案件IDを Claude に伝える（案件IDには店名が入らないのでチャットに書いてよい）。
3. **Claude**: `L to-xlsx --case CASE-202612-001` でブックを作り、`L validate --case …` が `ok` であることを確かめる。
4. 根拠のファイルの置き場 `cases/<案件ID>/files/` に、`notes/`・`mail/`・`docs/`・`receipts/` を作ってよい（Claude が作る。中身は非公開）。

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

1. 領収書（写真・PDF）を `cases/<案件ID>/files/receipts/` に置く（オーナーが渡したものを Claude が置いてよい）。
2. **Claude**（領収書があるとき）:

   ```bash
   L add expense --case CASE-202612-001 date=2026-12-03 amount_jpy=1650 category=travel paid_by=second_root reimbursable=false basis=measured receipt_ref=files/receipts/2026-12-03-train.pdf --by claude
   ```

   `receipt_ref` のファイルが無いと `EVIDENCE_FILE_MISSING`。
3. 領収書が無いもの、お客様が払ったもの（`paid_by=customer`、費用には入らないが記録する）は、オーナーが Excel か CLI で。

### 3.4 ヒアリング

- **前**: Claude が質問の一覧を作る（台帳の外のメモ。項目は `pages`・`content`・`design_taste`・`menu_or_services`・`hours_access`・`photos`・`domain`・`cms`・`seo`・`schedule`。予算・契約条件・お客様の希望は**オーナーが聞く**）。
- **中**: オーナーが聞く。お客様の言葉をできるだけそのままメモする（録音するならお客様の同意を取る）。
- **後**:
  1. オーナーのメモ（または文字起こし）を `cases/<案件ID>/files/notes/2026-12-03-hearing.md` に置く。
  2. **Claude** がメモから、お客様の言葉を 1 項目 1 行の**未確定**で記録する:

     ```bash
     L add hearing --case CASE-202612-001 recorded_on=2026-12-03 topic=pages "statement=施工実績を一番上に出したい" status=unconfirmed source=customer_words evidence_ref=files/notes/2026-12-03-hearing.md --by claude
     ```

  3. **オーナー**が、確かにそう決まったものだけを**確定の行**として足す（Excel の「ヒアリング」シートに `status=confirmed`・`decided_by=customer`・`decided_on` を書いて §3.5、または CLI の `--by owner`）。前の未確定の行は書き換えず、新しい行で置き換える（`superseded_by`）。
  4. 制作側の提案は `status=producer_proposal`。Claude の下書きは `source=claude_draft` で、確定にはできない。

### 3.5 Excel から取り込む

前提: ブックは WSL の `sr-designgen` の置き場（0700）にあり、Windows の利用者からは直接開けない見込み。Claude は Windows のドライブに届かない。だから **オーナーが `sudo` で写す**（D5）。この道は**まだ確かめていない**（仕様 §11）ので、最初の 1 回を試験にする。

1. **Claude**: `L to-xlsx --case CASE-202612-001`（最新のブックを作る）。
2. **オーナー**（WSL の端末）: ブックを Windows 側の作業用のフォルダに写す。

   ```bash
   sudo cp /home/sr-designgen/second-root-business/cases/CASE-202612-001/case.xlsx /mnt/c/Users/<Windowsの利用者名>/Documents/sr-ledger/CASE-202612-001.xlsx
   ```

3. **オーナー**（Excel）: 開いて、各シートの**一番下の空いた行**に書く。行IDの列は**空のまま**。既にある行は直さない（直すときは §3.5 の 7）。保存して **Excel を閉じる**。
4. **オーナー**: 置き場の受け口（`inbox/`、最初の 1 回だけ作る）に戻す。

   ```bash
   sudo install -D -o sr-designgen -g sr-designgen -m 0600 /mnt/c/Users/<Windowsの利用者名>/Documents/sr-ledger/CASE-202612-001.xlsx /home/sr-designgen/second-root-business/inbox/CASE-202612-001.xlsx
   ```

5. **Claude**: 形の確認だけ `L from-xlsx --case CASE-202612-001 --in ~/second-root-business/inbox/CASE-202612-001.xlsx --dry-run --by claude`。日付や選択肢の誤りがあればオーナーに行番号を伝える（オーナーの決めごとの行は `…_BY_CLAUDE_ACTOR` で拒否と出るが、それは正しい）。
6. **オーナー**: 本番の取り込みを §1.2 の形で 1 回:

   ```bash
   … cli.ts from-xlsx --case CASE-202612-001 --in /home/sr-designgen/second-root-business/inbox/CASE-202612-001.xlsx --by owner
   ```

   `ok from-xlsx … time_entries+3 …` が出れば完了。台帳がブックを作り直す。Windows 側の古い写しは使わない（次は 1 からやり直す）。
7. 既存の行を直したいとき: 1・2 で**新しい**ブックを写し、その行を直して、6 を `--accept-edits` 付きでオーナーが打つ（古いブックからは `STALE_WORKBOOK` で止まる）。
8. 拒否されたら、何も書かれていない（全部か無しか）。メッセージの `NOT_IMPORTED@シート:行` と次の手順に従う（仕様 §5）。
9. 終わったら Windows 側の写しをどうするかはバックアップの方針（§4）に合わせる（暗号化していない写しを Windows に残し続けない）。

### 3.6 週の集計（毎週月曜、Claude）

1. `L validate`（全案件）。`INVALID` があればオーナーに伝える。`OPEN_CASE_STALE`（60 日を超えて段階の変化なし）も伝える。
2. `L aggregate --json`（全案件）と `L aggregate --case <ID> --json`（動いている案件ごと）。
3. `L export-csv` → `exports/time_entries.csv` から、先週（月〜日）の行を日付で絞って、種類 × 目的の分を足す（今の CLI の `aggregate` には期間の指定が無い。期間の指定 `--from/--to` を足すのは別の小さな PR の候補）。
4. オーナーへの報告（**チャットだけ**。Issue・PR・公開の文書に出さない）: 案件ID・匿名のラベル・段階、先週のオーナーの時間（営業／制作／研究開発／資産）、AI の時間と回数（利用枠ごと）、お客様待ち、未確定のヒアリングの数、権利が未確認の素材の数、注意（`HOURS_INCLUDE_ESTIMATES` など）。店名・金額の細部は書かない（金額はオーナーが自分で `aggregate` を見る）。
5. 公開してよい学び: `L learnings` の出力を**オーナーが読んでから**、Issue に貼るかを決める（仕様 §7）。

### 3.7 段階・書類・入金

- 段階: Claude が `lead → meeting → proposal`、`production → delivered → invoiced` を `L stage --case … --to meeting --on 2026-12-05 --by claude` で。**contracted・paid・closed・lost・cancelled はオーナー**。
- 書類: 見積・契約・請求の**状態**だけ（条件の文面は `files/docs/` の非公開の書類）。金額・期日・名目はオーナー（Claude の行は `doc_ref` が要る）。
- 入金: オーナーだけ（`add payment`）。
- 営業プール: 案件にならなかった候補への営業の時間は、その月の `CASE-POOL-YYYYMM` に（`L pool --month 2026-12 --by claude` で作る）。

## 4. バックアップ

失うと困るのは `cases/`（正本と根拠のファイル）。`exports/` と `case.xlsx` は作り直せる。中身はお客様の名前・連絡・契約・入金を含むので、**暗号化しない写しを置き場の外に置かない**のが原則。

| 案 | どこへ | 頻度 | 暗号 | 利点 | 危険・手間 |
|---|---|---|---|---|---|
| B1 | WSL の中だけ（置き場の中に日付つきの tar） | 毎日 | 不要（同じ 0700 の中） | 手間ゼロ、Claude が自動で作れる | **WSL の仮想ディスクが壊れる・消えると全部失う**。単独では不可 |
| **B2（推奨）** | Windows 側のフォルダ（オーナーの PC、`sudo cp` で写す） | 週 1 回（月曜の集計の後）＋ 契約・入金・納品の直後 | **する**: gpg の共通鍵（AES256）。合言葉はオーナーのパスワード管理アプリだけ | WSL が壊れても戻せる。費用ゼロ。外部のサービスに出ない | オーナーが週 1 回コマンドを 2 つ打つ。PC そのものが壊れると失う（B3 か B4 と組み合わせる） |
| B3 | B2 の暗号化した写しを、オーナーのクラウドのフォルダ（OneDrive など）にも | B2 と同じ | B2 のまま（暗号化した物だけを出す） | PC が壊れても戻せる | 外部のサービスに置く（暗号化していても）。どのサービスかはオーナーが決める |
| B4 | 外付けの USB のドライブ | 月 1 回 | する（B2 と同じ物を写す） | ネットに出ない | 置き忘れ・紛失。手間 |
| B5 | 非公開の Git の repo（§5 の (c)） | 書くたび | GitHub の非公開（at-rest は GitHub 任せ） | 履歴が残る | 新しい repo の作成の承認、お客様のデータを第三者のサービスに置く判断。推奨しない |

**推奨: B2 ＋ B3（または B4）**。手順の案（Claude が 1・2、オーナーが 3・4）:

1. Claude: 週の集計の後、置き場の中に tar を作る（暗号化していない tar は置き場の 0700 の中だけ）。

   ```bash
   tar -C /home/sr-designgen -czf /home/sr-designgen/second-root-business/backup-2026-12-07.tar.gz second-root-business/cases second-root-business/templates
   ```

2. Claude: `sha256sum` の値をオーナーに伝える。
3. オーナー（WSL の端末）: 暗号化しながら Windows 側へ写す（合言葉はその場で入れる。Claude は合言葉を知らない）。

   ```bash
   sudo gpg --symmetric --cipher-algo AES256 --output /mnt/c/Users/<Windowsの利用者名>/Documents/sr-backup/sr-business-2026-12-07.tar.gz.gpg /home/sr-designgen/second-root-business/backup-2026-12-07.tar.gz
   ```

4. オーナー: 置き場の中の暗号化していない tar を片付けるか（何世代残すか）を決める。Claude はファイルを消さない。
5. 戻せるかの確かめ（月 1 回、オーナー）: 暗号化した写しを別の場所で `gpg --decrypt` して tar の一覧（`tar -tzf`）が出ること。

- 決めること（D3）: 方式（B2 の他に B3 か B4 か）、頻度、合言葉の保管、世代の数、置き場の中の tar の扱い。
- WSL の `gpg` は入っている（2026-12-01 に確認）。`age`・`7z`・`zip` は入っていない。

## 5. 実案件 A の専用プロジェクトとの受け渡し

前提: 実案件 A の専用プロジェクトは、実案件 A の制作のための別の Claude のプロジェクト（セッション）。台帳の時間・ヒアリング・素材の記録をそこからも付けたい。**どの案でも、お客様のデータを公開の `second-root` repo に置かない**。

| 案 | 中身 | 利点 | 危険 | 承認 |
|---|---|---|---|---|
| **(a) 同じ利用者・同じ非公開の置き場を CLI で**（推奨） | 専用プロジェクトのセッションも jail の中の `sr-designgen` で動かし、台帳専用の worktree（§1.2）の CLI で同じ `~/second-root-business/` を読み書きする | 正本が 1 つ。ロック（`CASE_LOCKED`）と版（`REVISION_CONFLICT`）が同時の書き込みを守る。写しが増えない。見張り（`--by claude`）がそのまま効く | ① 専用プロジェクトが**他の案件も読める**（利用者が同じなので案件ごとの隔たりは無い）。② 専用プロジェクトが自分の repo に `case.json` を写してしまう（→ 置き場の CLI は git の作業ツリーへの書き出しを拒否するが、手で `cp` すれば入る。規則で禁じる）。③ 専用プロジェクトがクラウドのセッションなら WSL に届かず使えない | オーナーの決定（D4）。設定の変更は無し。`SR_LEDGER_ACTOR=claude` をそちらにも付けるなら D2 と同じ承認 |
| (b) 書き出し・取り込みの束（JSON とファイル、sha256 の目録）をオーナーが運ぶ | 置き場から案件 1 つ分（`case.json`・`files/`）と `manifest.json`（各ファイルの sha256）を束にし、オーナーが専用プロジェクトの環境へ運ぶ。戻すときも束で | 案件 1 つだけを渡せる（他の案件が見えない）。環境が別（クラウド）でも使える | ① **正本が 2 つになる**: 両方で書くと食い違い、今の CLI には束を合わせる機能が無い（取り込みは Excel の新しい行だけ）。② 束が運ぶ途中で残る（暗号化と片付けが要る）。③ 束を作る・確かめる機能は**まだ無い**（`tar` と `sha256sum` の手作業か、小さな機能の追加） | オーナーの決定。運ぶのはオーナー。クラウドの環境にお客様のデータを置く判断もオーナー |
| (c) 業務データ用の非公開の Git の repo | 置き場を非公開の repo にし、両方のプロジェクトが clone する | 履歴・差分（JSON は 1 行ずつ）、どこからでも使える | ① **新しい repo の作成**と、お客様のデータを GitHub（第三者）に置く判断。② 置き場が git の作業ツリーになると、**今の CLI が置き場として拒否する**（`ROOT_FORBIDDEN_*`）ので、CLI の変更が要る。③ 公開の repo と取り違えて push する危険。④ 両方の clone で書くと git の衝突（ロックが効かない） | **新しい非公開 repo の作成の承認**、CLI の変更の承認。推奨しない |
| (d) 無し（専用プロジェクトが自分の写しを持つ） | 専用プロジェクトが独自のメモ・表で時間などを付ける | 準備ゼロ | ① 同じ数字を 2 か所に打つ（仕様 §2 が避けたこと）。② 1 件あたりの時間と利益の実測が台帳に残らない。③ 見張り（確定・金額・入金を AI が埋めない）が効かない。④ 写しの置き場が repo の中になる危険 | 承認は要らないが推奨しない |

**推奨: (a)**。理由: 正本が 1 つのまま、ロック・版・実行者の見張りがそのまま効き、お客様のデータが WSL の非公開の置き場から出ない。危険 ①（他の案件も見える）は、今は実案件が 1 件で、同じオーナーの業務なので受け入れられる（案件が増えて分けたくなったら `--root` で置き場を分ける）。

(a) の決まり（専用プロジェクトの最初の指示に入れる）:

1. 台帳は `~/work/sr-ledger-cli` の CLI だけで触る。`case.json` を直接書き換えない。**`--by claude` を必ず付ける**。
2. 台帳の中身（`case.json`・ブック・CSV・`files/`）を、専用プロジェクトの repo・`~/work/` の下・Issue・PR・チャットの添付に**写さない**。専用プロジェクトの repo が非公開でも同じ。
3. 使ってよいのは自分の案件IDだけ（`--case CASE-202612-001`）。`aggregate`・`export-csv` の全案件の出力を作らない（週の集計は Second Root 側の Claude が行う）。
4. 店名を書いてよいのは非公開の置き場の中だけ。公開に出す名前は匿名のラベル。
5. 専用プロジェクトがクラウドのセッションで WSL に届かないと分かったら、(b) に切り替える前にオーナーに聞く（束の機能は無く、正本が 2 つになるため）。

## 6. 最初の 1 週間の確かめ（実案件 A の前に、架空の案件で）

| ☐ | 確かめること | 誰 |
|---|---|---|
| ☐ | 台帳専用の worktree を作り、`L validate` が通る | Claude |
| ☐ | §3.5 の Excel の往復（`sudo cp` → Excel で 1 行足す → 保存 → `install` で戻す → `--dry-run` → オーナーの取り込み）を架空の案件 `CASEF-202612-001` で 1 回。本物の Excel で開けるか・保存したブックを読めるか（仕様 §11 の未確認） | オーナー ＋ Claude |
| ☐ | オーナーの `admin.sh run … --by owner` の形が通る | オーナー |
| ☐ | バックアップ（§4 の 1〜3）と、戻せるかの確かめ（5）を 1 回 | Claude ＋ オーナー |
| ☐ | 上が通ったら、実案件 A を `new` で開く | オーナー |

## 7. してはいけないこと（まとめ）

- お客様のデータ（案件名・店名・人名・連絡先・金額・契約・写真）を公開の repo・Issue・PR・公開の文書に書かない。公開してよいのは `learnings` の出力を**オーナーが読んだもの**だけ。
- Claude が `--by owner` を名乗らない。オーナーの決めごとを Claude が埋めない。
- 暗号化していない写しを置き場（0700）の外に残し続けない。
- 置き場のファイルを Claude が消さない（ロックのファイルの片付けも、`ps -p <pid>` で持ち主が動いていないことを確かめた上でオーナーに確認してから。仕様 §8）。
- `SR_LEDGER_ACTOR` などのセッションの設定を Claude が自分で変えない（D2）。
