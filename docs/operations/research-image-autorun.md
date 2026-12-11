# 研究用の架空の画像の自動実行（srimg v2.1 の runner）— 導入と取り消しの手順

> **状態: 試作。WSL には入れていない。** 設置・有効化・jail の再起動・事前承認は、オーナーが WSL の root で行う操作で、Claude は行わない。
> 規則は `docs/MVP_SPEC.md` §7.1 の「研究用の架空の画像の自動実行」。

## 0. しくみ

```
オーナー（一度だけ、root）: check → apply → approve-study → （jail の再起動）→ enable
Claude（毎回、jail）      : packet・素材の台帳・project を /srv/sr-srimg/requests/<承認 ID>/ に置く（依頼はデータだけ）
timer（10 分ごと、オーナーの利用者） : 入れた写しの照合 → 依頼を 1 件、自分の場所へ写す → 事前承認の範囲かを確かめる
                                     → srimg v2.1 の approve → run（箱の中の Codex）→ /srv/sr-srimg/results/<研究 ID>/ へ
Claude（毎回）            : 結果を読む → 技術の検査・目視の評価 → 研究版へ組み込み → オーナーに報告
```

- runner と srimg は `/usr/local/lib/sr-srimg/` の root の持ち物の写しだけが動く。毎回 `SHA256SUMS` と権限を確かめる。
- 動くのはオーナーの利用者。root でも sr-designgen でもない。sudo を使わず、unit で権限の昇格（`NoNewPrivileges`）を禁じる。
- 受け渡しは 2 つのフォルダだけ。jail には drop-in の Bind で見せる。今の `/srv/sr-capture` と同じ型。
  - `requests` は Claude が書き、オーナーの runner は読むだけ。
  - `results` は runner が書き、Claude は読むだけ。
- 承認の記録と台帳はオーナーの HOME（`~/sr-approvals/srimg/`）、runner の状態は `~/srimg-auto/` にある。Claude からは見えない。

## 1. 導入（オーナー、WSL の root、一度だけ）

Claude が `make_bundle.py` で束（runner・srimg v2.1・unit・timer・drop-in・設置の道具・`SHA256SUMS`）を作り、次の 3 つを知らせる。

- 束の場所
- `SHA256SUMS` の SHA-256（`--expect` に使う）
- `srimg-autorun-setup.sh` の SHA-256

束は Claude が書ける場所にあるので、設置の道具そのものを、まず root だけが読める場所へ写し、手で確かめてから動かす。

```bash
B=<束のフォルダ>
sudo install -d -m 0700 /root/sr-srimg-setup
sudo install -m 0700 $B/srimg-autorun-setup.sh /root/sr-srimg-setup/
sudo sha256sum /root/sr-srimg-setup/srimg-autorun-setup.sh          # Claude が知らせた値と同じか、目で確かめる
S=/root/sr-srimg-setup/srimg-autorun-setup.sh
sudo bash $S check --bundle $B --expect <SHA256SUMS の SHA-256>      # 読むだけ
sudo bash $S apply --bundle $B --expect <SHA256SUMS の SHA-256> --yes
```

`check` と `apply` は、束のファイルを root だけが読める一時の場所（`/root/.sr-srimg-stage.*`、0700）へ一度だけ写す。そのうえで、写しの `SHA256SUMS` が `--expect` と同じこと、各ファイルがその `SHA256SUMS` と同じこと（設置の道具も含む）を確かめ、以後は写しだけを使う。写すときはリンクを通らず、普通のファイルだけを 5 MB までで写す（リンク・FIFO などは断る）。`/usr/local/lib/sr-srimg/SHA256SUMS` には、照合した束の行をそのまま入れ（入れた物から作り直さない）、入れた後にもう一度照合する。

`apply` は次を行う。

- グループ `sr-srimg` を作り、オーナーと sr-designgen を入れる。
- `/srv/sr-srimg/{requests,results}` を作る（2750）。
- 写しを `/usr/local/lib/sr-srimg/` へ置く。
- unit と timer を置く（有効にはしない）。
- jail の drop-in を置き、`daemon-reload` する。

残る注意: `--expect` と設置の道具の SHA-256 は、Claude の知らせから来る。束が、レビューを受けた中身と同じことまでは、この照合では確かめられない。気になるときは、レビューした人に束の SHA-256 を別に出してもらい、見比べる。

## 1.5 研究の CODEX_HOME のサインインと、unit の中での点検（オーナー、研究ごと）

研究の CODEX_HOME（例 `.codex-srimg-mkstudy`）に、ChatGPT のサインインが要る。オーナーの利用者で（sudo なしで）一度だけ打つ。

```bash
install -d -m 700 "$HOME/.codex-srimg-<名前>"         # 無ければ作る（srimg は 700 のフォルダだけを使う）
env -u OPENAI_API_KEY -u CODEX_API_KEY -u OPENAI_BASE_URL CODEX_HOME="$HOME/.codex-srimg-<名前>" codex login --device-auth
```

MKSTUDY-2026-12 の `.codex-srimg-mkstudy` は、手動の生成でサインイン済み。

そのうえで、入れた unit と同じ設定で、srimg の点検を一度だけ動かす（生成はしない。利用枠を使わない）。

```bash
sudo bash $S smoke --codex-home .codex-srimg-<名前>
```

`smoke` は、入れた unit の `[Service]` の設定をそのまま `systemd-run` に渡し、`srimg probe` を動かす。確かめるのは次のとおり。

- 箱（bubblewrap）を作れ、守るべき場所が見えない。
- Codex の版、道具を減らす設定、ChatGPT のサインイン、メモリ。
- 結果の場所（`/srv/sr-srimg/results/_probe/`）へ書ける。

通らなければ `enable` しない。表示の理由を Claude に伝える。

## 2. 研究ごとの事前承認（オーナー、root）

```bash
sudo bash $S approve-study --study mkstudy-2026-12 --not-after 2026-12-31T14:59:59Z \
  --max-materials 39 --max-launches 78 --codex-home .codex-srimg-mkstudy --prefix MKSTUDY-IMG- --yes
```

- 上限と期限は、その研究の例外を超えない値にする。**`approve-study` は、研究の例外の上限そのものは確かめられない**（例外は規則の文書にあり、道具は読まない）。値はオーナーが例外と見比べて書く。
- 期限は今から 90 日以内にする（道具が断る）。
- runner は、承認 ID が `--prefix` で始まる承認（手動・自動とも）を、その研究の承認として数える。研究の承認 ID は、すべてこの接頭辞で始める。
  - 起動は、承認ごとに「与えた上限」と「使った数」の大きい方を数える。使わなかった枠は、承認の期限が切れても、ほかの承認に回さない。
  - 1 つの依頼の起動は 24 回まで（時間の上限の中で終わるように）。大きな依頼は分ける。
  - 素材は、素材の ID と、そのプロンプトの SHA-256 の両方で予約を数える。名前を変えた同じプロンプトも重複として断る。
- MKSTUDY-2026-12 は、今の承認（試作 R2・R3、本生成 A・B。どれも `MKSTUDY-IMG-` で始まる）で、例外の起動の上限（試作 6・本生成 A 60・本生成 B 12、計 78）をすでに与え切っている。この数え方では、MKSTUDY-2026-12 に自動実行の枠は残っていない。自動で作るには、規則で新しい枠を決め、それに合わせて `approve-study` を書く。
- 利用枠の上限は `--max-usage-percent`（既定 90）。新しい研究は、その研究の `approve-study` を書くまで動かない。
- ARSTUDY-2026-12（`docs/MVP_SPEC.md` §7.1 の「研究の例外 ARSTUDY-2026-12」）は、その例外が develop に入った後に、オーナーが次のように書く（例外の上限: 46 素材・起動 55 回・2027-01-31 まで。CODEX_HOME は 1.5 の手順で別にサインインする）。`--not-after` は 2027-01-31 の JST の終わり（UTC で 2027-01-31T14:59:59Z）。

```bash
sudo bash $S approve-study --study arstudy-2026-12 --not-after 2027-01-31T14:59:59Z \
  --max-materials 46 --max-launches 55 --codex-home .codex-srimg-arstudy --prefix ARSTUDY-IMG- --yes
```

## 3. 有効にする（オーナー、root）

```bash
# 前に: 1.5 の smoke が通ったこと
sudo systemctl restart sr-jail-claude.service       # jail の Claude に受け渡しのフォルダを見せる（Remote Control が 1 回切れる）
sudo bash $S enable --yes                            # スイッチを入れ、timer を有効にする
```

## 4. 毎回の流れ（オーナーの操作なし）

- Claude が依頼を置く（`srimg-request.py`）。runner は次の回（10 分以内）に 1 件を拾う。
- 承認の前に `srimg probe` で点検する。サインインが無い・メモリが足りない・同じ CODEX_HOME の手動の生成が動いている等で通らなければ、承認を作らずに「deferred」として延ばし、次の回にもう一度試す（起動の枠を使わない）。
- その研究の承認（手動を含む）の生成が動いている最中なら、凍結せずに「deferred」で延ばす。
- 延ばした研究は、その回は飛ばし、ほかの研究の依頼へ進む（1 つの研究の不具合が、ほかの研究を止めない）。
- 利用枠の使った割合が上限以上なら、これも「deferred」で延ばす。利用枠は ChatGPT のアカウントごとなので、すべての研究の受領書の記録を見る。
- 結果は次の場所に置かれる。
  - `/srv/sr-srimg/results/<研究 ID>/status/<承認 ID>.json`: finished、stopped、rejected、deferred と、その理由。
  - `runs/<承認 ID>/raw`（画像）
  - `receipts`（受領書）
  - フォルダの権限は §6.7（v2.1 では `runs/` が 2700 になり、Claude が画像を読めない不具合がある）。

## 5. 止まったとき（オーナー）

runner は、次のときにその研究を凍結する。凍結すると、解除まで次の依頼を拾わない。

- srimg が止まったとき（時間切れを含む。時間切れの作り直しは、今までどおりオーナーの確認が要る）
- 承認の記録ができた後で止まったとき（事前点検の失敗を含む。起動の枠は、その承認の上限の分が使われたまま）
- その研究の承認（手動を含む）に、確かめていない停止か、結果の分からない回が残っているとき（依頼は残し、解除の後に拾う）
- 前の実行が途中で終わったとき（強制終了・メモリ不足・時間切れ）。runner は実行中の印を残し、次の回でそれを見つけて凍結する
- 実行中に予想していない誤りが起きたとき、止める合図（SIGTERM）を受けたとき

承認の記録ができる前に srimg が packet を断っただけ（素材が多すぎる等）なら、その依頼を rejected にし、研究は凍結しない。

原因を確かめてから、オーナーの利用者で次を打つ。自動の承認は、承認の記録が結果の場所を指しているので、srimg のどのコマンドにも `--auto-store /srv/sr-srimg/results` を付ける。

```bash
L=/usr/local/lib/sr-srimg; R=/srv/sr-srimg/results
python3 -I $L/srimg.py status   --approval <承認 ID> --auto-store $R
python3 -I $L/srimg.py ack-halt --approval <承認 ID> --confirm <承認 ID> --auto-store $R   # 停止を確かめた
python3 -I $L/srimg.py resolve  --approval <承認 ID> --exec <回の番号> --auto-store $R       # 結果の分からない回を片づける
python3 -I $L/srimg.py run      --approval <承認 ID> --confirm-run <承認 ID> --auto-store $R   # 続きを手で動かすとき
python3 -I $L/srimg-autorun.py unfreeze --study <研究 ID> --confirm <研究 ID>
```

- `unfreeze` は、その研究に、確かめていない停止か結果の分からない回がある承認が残っていると断る。先に `ack-halt` か `resolve` を打つ。
- 手で `run` を打つ道は、runner の研究の上限（起動・素材・利用枠）を確かめない。承認の記録の上限の中でだけ動く。
- `unfreeze` は、有効な事前承認の無い研究（取り消した研究）では断る。
- `systemctl stop` で止めると、unit は `KillMode=control-group` で、全部の process に SIGTERM を送る。srimg の生成の子は、今の 1 回を中断として台帳に書いて終わる（Codex を止めて最大 30 秒待つ）。runner はそれを待ち、結果を stopped として研究を凍結する。90 秒で終わらなければ systemd が残りを止める。そのときは結果の分からない回が残るので、`resolve` で片づける。

## 6. 取り消しと停止（オーナー、root）

```bash
sudo bash $S revoke-study --study <研究 ID> --yes     # その研究の事前承認を取り消す（.revoked として残す）
sudo bash $S disable --yes                            # timer を止め、スイッチを切る
sudo systemctl stop sr-srimg-autorun.service          # 動いている 1 件も止める（多くは台帳に中断として残る。残らなければ resolve）
```

完全に外すとき:

```bash
sudo bash $S uninstall --yes
sudo systemctl restart sr-jail-claude.service         # jail から受け渡しのフォルダを外す（Remote Control が 1 回切れる）
```

`uninstall` は次を行う。

- timer を止めて無効にし、動いている 1 件を止める。
- unit・timer・jail の drop-in・`/usr/local/lib/sr-srimg` を消し、`daemon-reload` する。
- オーナーと sr-designgen を、グループ `sr-srimg` から外す。
- スイッチを切り、すべての事前承認を `.revoked` にする（入れ直しても、古い事前承認は生き返らない）。
- `/etc/sr-srimg` と `/srv/sr-srimg` は記録として残す（消すかはオーナーの判断）。

## 6.4 残る小さな危険（受け入れたもの）

- 点検（probe）が CODEX_HOME の lock を放してから、承認の事前点検が取り直すまでの短い間に、オーナーが同じ CODEX_HOME で手の生成を始めると、承認の記録の後で止まり、研究が凍結され、その承認の上限の起動の枠が使われたままになる。自動実行を有効にしている研究では、同じ CODEX_HOME で手の生成をしない。

## 6.5 版の更新（入れ直し）

新しい srimg は SHA-256 が変わり、古い承認の記録を扱えない（ack-halt・resolve も断る）。次の順で行う。

1. `disable` を打ち、動いている 1 件が終わるのを待つ。
2. すべての停止を片づけ、凍結を解く（`ack-halt`・`resolve`・`unfreeze`）。
3. 新しい束で `check` → `apply`。`apply` は、runner が動いている、timer が有効、研究が凍結中、今入っている srimg で作った承認に確かめていない停止か結果の分からない回が残る、のどれかなら断る（初めての設置と、ほかの版（v1・v2）の承認は数えない）。
4. 事前承認は古い srimg の SHA-256 を固定しているので、研究ごとに `approve-study` を打ち直す。
5. `smoke` → `enable`。

## 6.6 jail の検査（2026-12-05、実機の初回の設置で分かったこと）

- jail の起動の前の検査（`scripts/sales-design-capture/jail/probe.py`）は、`/srv` に知らないフォルダがあると、`SRV_NOT_EMPTY` で起動を断る。
- 自動実行の受け渡しのフォルダ（`/srv/sr-srimg/requests` は読み書き、`/srv/sr-srimg/results` は読むだけ）と、閲覧用の zip の受け渡しのフォルダ（`/srv/sr-demos/outbox`・`status`）を、mount の読み書きの別も含めて許すように直した。
- 実機はオーナーが直した。リポジトリの `probe.py` も同じ内容にした（jail の入れ直しで戻らない）。

## 6.7 結果のフォルダの権限（2026-12-07 に見つけた不具合と、v2.2 の修正の案。未設置）

- **不具合（v2.1）:**
  - srimg は起動の時に umask を 077 にする。そのため、自動実行の置き場のフォルダを `os.mkdir(…, 0o750)` で作っても 700 に削られる。
  - setgid の印は親から受け継ぐので、`runs/`・`runs/<承認 ID>/`・`raw/` が 2700 になる。
  - その結果、Claude（グループ sr-srimg）は画像を読めない。ファイル（画像は 640）と、runner が作る `status/`・`inbox/`（2750）は正しい。
  - ARSTUDY の試作では、オーナーが `runs/` と試作のフォルダに g+x、`raw/` に g+rx を手で足した。受領書・ファイル・書き込みの権限は変えていない。
- **v2.2 の修正（srimg の本体はリポジトリの外。束で入れる）:**
  - フォルダの mode:

    | フォルダ | mode | グループにできること |
    |---|---|---|
    | `runs/`・`runs/<承認 ID>/` | 2710 | 通るだけ（一覧は見えない） |
    | `raw/` | 2750 | 画像の一覧と読み取り |
    | `receipts/` | 2700 | 何もできない（今と同じ） |

  - グループの書き込みは、どこにも足さない。
  - フォルダを作る `os.mkdir` の間だけ umask を外し、例外でも必ず戻す。chmod は呼ばない（setgid の下で `RestrictSUIDSGID` に断られないように）。
  - 作った後と既にある段で、リンクでない・自分の持ち物・グループか他人が書けない・他人に開いていない、を確かめる。受領書のフォルダは、グループに開いていれば止まる。
  - 手動の経路（`--auto-store` なし）は変えない。
  - runner の結果の記録（`status/<承認 ID>.json`）に、画像ごとの決まった項目だけを足す: 回の番号・素材 ID・試行・ファイル名・SHA-256・判定・寸法・内部の画像生成の回数。packet と srimg の SHA-256 も足す。受領書の残りの項目（利用枠など）とプロンプトの本文は写さない。Claude の検査の道具は、受領書を開かずに、この記録で画像の真正性と承認・素材との対応を確かめる。
- **試験（ダミーの環境だけ）:** 既存の `run_tests.py`・`run_autorun_tests.py`（変異テストつき）と、新しい `run_permfix_tests.py` の 23 件（正常系 6・異常系 7・権限の逸脱の防止 8・照合の分岐 2）。この実行環境では 2 つ目の利用者と setgid の設定を作れないので、グループの権限は mode と所有の検査で、setgid は lstat の偽装の単体テストで確かめた。
  - 結果（2026-12-07）: `run_tests.py` 71 件・`run_autorun_tests.py` 27 件と変異の検出 39/39（v2.1 と同じ）、`run_permfix_tests.py` 23/23。独立のコードレビュー: 2 回目で PASS（Critical・High・Medium 0）。
  - 残る Low: ACL の名前つきの項目は mode の検査に見えない。検査の道具は渡された研究のフォルダを信じる（受領書の方式と同じ）。
- **設置（別の承認）:**
  - §6.5 の順で行う。新しい srimg の SHA-256 で、事前承認を研究ごとに打ち直す。
  - 消費した起動は引き継がれる。runner は承認の記録と台帳の消費から研究の上限を数えるため。
  - 古い srimg で作った承認（今の ARSTUDY の試作など）は、新しい srimg では動かない。そのため、v2.1 の承認で残りの生成をするなら、その後に入れる。
  - 既に 2700 で作られた `runs/` は作り直さず、chmod もしない（標準エラーに注意を出す）。グループが通れるようにするには、オーナーが一度だけ g+x を足す。

## 7. 状態を見る

- オーナー（root）: `sudo bash $S status`
- オーナーの利用者: `python3 -I /usr/local/lib/sr-srimg/srimg-autorun.py status`

表示するもの: 事前承認、使った起動と予約した素材、凍結の有無、最後に記録された利用枠。追加の購入の設定は、道具からは確かめられない。

## 8. srimg v2.3（2026-12-08。未設置。設置はオーナーの承認の後）

- **code mode の待機の別の形:**
  - ARSTUDY の本生成 A の 2 回目（W01G3）は、code mode の待機 `wait` が `custom_tool_call` ではなく `function_call` の形で記録され、許可の一覧の外の道具として止まった（`stop:risky_tool_call`）。
  - オーナーの読み取りの検査で、引数は `cell_id` と `yield_time_ms`（20000）だけで、直前の code mode の `exec` が告げた実行中の cell と一致した（無害な待機）。
  - v2.3 は、次のすべてを満たすときだけ、その待機を code mode の処理として扱う。1 つでも欠ければ、今までどおり止まる。
    - 引数が JSON の辞書で、鍵は `cell_id`（必須）と `yield_time_ms`（任意）だけ
    - 値の型と範囲（`cell_id` は 1〜32 字の英数字・`_`・`-` の文字列。`yield_time_ms` は、あるときは真偽値でない 1〜600,000 の整数で、単位はミリ秒。1 回の実行の時間の上限 600 秒と同じ。実際の記録は 20000）
    - 同じ記録の中で、先に code mode の出力の先頭が「Script running with cell ID …」と告げた、終わっていない cell
    - 待機の合計が 5 回以下
    - 呼び出しの番号が重ならない
  - wait を無条件には許さない。1 回の実行の時間の上限・ほかの停止の条件は変えない。
- **承認の結び直し（`srimg rebind`）:**
  - 道具の更新で承認が使えなくなるのを防ぐ（承認は srimg の SHA-256 に固定される）。
  - オーナーが自分の端末で打つ: `srimg rebind --approval <ID> --from-sha <元の SHA-256> --confirm <ID>`
  - 承認の記録は変えず、台帳に結び直しの 1 行を足す。上限・素材・消費・停止の記録は変えない。
  - 条件:
    - 停止と結果の分からない回が片づいていること
    - 期限の中であること
    - 結び直しの先が `/etc/sr-srimg/reviewed-srimg.sha256`（root の持ち物、1 行「<SHA-256>  <レビューの名>」）にあること
  - `--auto-store` と端末の無い経路では断る。
  - 停止の確認・凍結の解除はしない。
- **試験:**
  - `tests/run_fnwait_tests.py`: 待機の形の受け入れ・断り、実際の形（20 秒）、時間の上限、変異
  - `tests/run_rebind_tests.py`: 結び直しの正常・異常・権限・並列・凍結・戻し、変異
  - 既存の全件
- **設置の順:** 研究の例外の改定（`docs/MVP_SPEC.md` の ARSTUDY-2026-12 の 3・4）のマージの後に行う。研究の記録の手順に従う（リポジトリの外）。
- **レビューした版:** srimg.py `619c0afb57e50f919b7e03a694a2d357e6f9b94aebc4395cac473a905f641ffd`（runner・unit・timer・jail の設定・設置の道具は v2.2 と同じ）。束の SHA256SUMS の SHA-256 は `320e464ada83f68be2a571bfb9df2e4204d59e31d0c5c4a452a37de1fd7341da`。
- **残る注意:** 設置の道具の apply の「片づいていない承認」の確かめは、承認の記録の srimg の値が、入っている版と同じ承認だけを見る。結び直した承認は記録の値が古いままなので、次に道具を更新する前は、オーナーが結び直した承認の停止を手で確かめる。

## 9. 基準画像と品質の再試験（srimg v2.4。2026-12-08。未設置。オーナーの手動の経路の実証だけ）

- 目的: 同じ建物・車両・商品を、複数の写真で同じに保つ（基準画像先行方式）。本生成 A の品質の合格率は 47.6%（21 枚中 10 枚）で、文章だけでは、写らない部分の形（屋根の向き・窓の面・家具）が写真ごとにばらついた。
- オーナーの品質の記録の命令（対話の端末で。`--auto-store` では断る）:
  - `srimg quality-accept --approval <ID> --mid <素材> --sha <画像の SHA-256> --confirm <ID>`: 品質の合格（基準画像に使える）
  - `srimg quality-reject …`: 品質の不合格（再試験の対象）
  - 1 素材に 1 回だけ。画像の SHA-256 を打ち直して確かめる。生成・停止の確認・凍結の解除はしない。
- packet:
  - `references: {素材: [{approval, mid}]}`（1 素材に 1 枚まで。パス・URL は書けない）
  - `retest_of: [{approval, mid}]`
- srimg が確かめること:
  - 同じ研究（研究 ID と project.json の SHA-256 が同じ承認）
  - done
  - 品質の合格（基準）・不合格（再試験）の記録
  - オーナーの手元の写しの SHA-256（承認のときと、生成の消費を記録する前）
  - リンクでないこと
  - 試行は、同じ研究のすべての承認を合わせて 1 素材 2 回まで（まだ動かしていない承認の試行の上限も数える）。研究で試した素材は、`retest_of` が要る
  - 承認はオーナーの対話の端末からだけ（runner・パイプは断る。実環境の手の承認は `--auto-store` を使うので、`--auto-store` そのものでは分けない）
- 基準画像は、箱から見える作業のフォルダへ写して `codex exec -i` で渡す。srimg の固定の文で、基準画像を生成に含めるよう指示する（含めたかは記録に残し、含めなければ `ref:not_requested`）。モデルが画像の呼び出し（code mode・直接の呼び出しの両方）で `referenced_image_paths`（任意のパス）を使うか、入力が読めなければ、その回は止める。
- 変えない物: 箱、シェル・画像の閲覧の道具を切ること、プロンプトの `--image`・URL の断り、起動の回数、内部の生成の 1 回、追加課金の禁止。
- runner（自動実行）は変えない。実証はオーナーの手動の経路だけ。
- **設置の順:** この改定（`docs/MVP_SPEC.md` の ARSTUDY-2026-12 の 3）のマージの後。研究の記録の手順に従う（リポジトリの外）。設置・品質の記録・実証の生成は、それぞれオーナーの別の承認。
- **レビューした版:** srimg.py `a594401929d87ef8cbc408685c9395a6cfffd45de384f4889d25300a56064772`（runner・unit・timer・jail の設定・設置の道具は v2.3 と同じ）。束の SHA256SUMS の SHA-256 は `fbc7ff9b73b38eacaeaf101be859dae57bbc5dabe3446f25a0b6a2f650f43135`。読むだけの道具: srimg_refcheck.py `33dd6ece98b426bc7dad6912b5a057d91414dadedc59ab12cd8b96b5f6acf863`、srimg_approvals_check.py `6d307cc1a737a956aefabac7fc0298e4285d612f31de97da3dfed9813e706a53`。
- **残る注意:**
  - 研究の試行（1 素材 2 回）は、ARSTUDY のすべての承認（`ARSTUDY-IMG-`）で承認のたびに数える（ほかの研究の規則は変えない）。数えるとき承認の置き場の承認を全部読み、読めない承認が 1 つでもあれば、その承認は止まる（安全側。設置の手順で、先にすべて読めることを確かめる）。
  - 参照画像を実際に要求したかは、読むだけの道具（`srimg_refcheck.py`）で、その回の Codex の記録から `num_last_images_to_include` の値が整数の 1 かを確かめる（値が 1 でない・不明なら成功にしない）。添付・参照の要求・実際の画像の品質を分けて評価する。
  - モデルが画像の呼び出しに任意のパスの鍵を書けば、空の値でもその回は止まる（安全側。その素材の試行を 1 回使う）。
