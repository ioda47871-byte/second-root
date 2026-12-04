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

`check` と `apply` は、束のファイルを root だけが読める一時の場所（`/root/.sr-srimg-stage.*`、0700）へ一度だけ写す。そのうえで、写しの `SHA256SUMS` が `--expect` と同じこと、各ファイルがその `SHA256SUMS` と同じこと（設置の道具も含む）を確かめ、以後は写しだけを使う。リンクのファイルは断る。`/usr/local/lib/sr-srimg/SHA256SUMS` には、照合した束の行をそのまま入れ（入れた物から作り直さない）、入れた後にもう一度照合する。

`apply` は次を行う。

- グループ `sr-srimg` を作り、オーナーと sr-designgen を入れる。
- `/srv/sr-srimg/{requests,results}` を作る（2750）。
- 写しを `/usr/local/lib/sr-srimg/` へ置く。
- unit と timer を置く（有効にはしない）。
- jail の drop-in を置き、`daemon-reload` する。

## 2. 研究ごとの事前承認（オーナー、root）

```bash
sudo bash $S approve-study --study mkstudy-2026-12 --not-after 2026-12-31T14:59:59Z \
  --max-materials 39 --max-launches 78 --codex-home .codex-srimg-mkstudy --prefix MKSTUDY-IMG- --yes
```

- 上限と期限は、その研究の例外を超えない値にする。**`approve-study` は、研究の例外の上限そのものは確かめられない**（例外は規則の文書にあり、道具は読まない）。値はオーナーが例外と見比べて書く。
- 期限は今から 90 日以内にする（道具が断る）。
- runner は、同じ接頭辞の手動と自動の承認のすべてを数える。
  - 起動は、承認ごとに「与えた上限」と「使った数」の大きい方を数える。使わなかった枠は、ほかの承認に回さない。
  - 素材は、素材の ID と、そのプロンプトの SHA-256 の両方で予約を数える。名前を変えた同じプロンプトも重複として断る。
- MKSTUDY-2026-12 は、今の承認（試作 R2・R3、本生成 A・B）で、例外の起動の上限（試作 6・本生成 A 60・本生成 B 12、計 78）をすでに与え切っている。この数え方では、MKSTUDY-2026-12 に自動実行の枠は残っていない。自動で作るには、規則で新しい枠を決め、それに合わせて `approve-study` を書く。
- 利用枠の上限は `--max-usage-percent`（既定 90）。新しい研究は、その研究の `approve-study` を書くまで動かない。

## 3. 有効にする（オーナー、root）

```bash
sudo systemctl restart sr-jail-claude.service       # jail の Claude に受け渡しのフォルダを見せる（Remote Control が 1 回切れる）
sudo bash $S enable --yes                            # スイッチを入れ、timer を有効にする
```

## 4. 毎回の流れ（オーナーの操作なし）

- Claude が依頼を置く（`srimg-request.py`）。runner は次の回（10 分以内）に 1 件を拾う。
- 結果は次の場所に置かれる。
  - `/srv/sr-srimg/results/<研究 ID>/status/<承認 ID>.json`: finished、stopped、rejected と、その理由。
  - `runs/<承認 ID>/raw`（画像）
  - `receipts`（受領書）

## 5. 止まったとき（オーナー）

runner は、次のときにその研究を凍結する。凍結すると、解除まで次の依頼を拾わない。

- srimg が止まったとき（時間切れを含む。時間切れの作り直しは、今までどおりオーナーの確認が要る）
- 承認の記録を作った後の事前点検（サインイン・箱・設定）で止まったとき
- 前の実行が途中で終わったとき（強制終了・メモリ不足・時間切れ）。runner は実行中の印を残し、次の回でそれを見つけて凍結する
- 実行中に予想していない例外が起きたとき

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
- `systemctl stop` で止めると、unit は `KillMode=mixed` で、まず runner に SIGTERM を送り、60 秒後に残りを止める。runner は実行中の印を残して終わるので、次の回でその研究は凍結される。

## 6. 取り消しと停止（オーナー、root）

```bash
sudo bash $S revoke-study --study <研究 ID> --yes     # その研究の事前承認を取り消す（.revoked として残す）
sudo bash $S disable --yes                            # timer を止め、スイッチを切る
sudo systemctl stop sr-srimg-autorun.service          # 動いている 1 件も止める（台帳には中断として残る）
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

## 7. 状態を見る

- オーナー（root）: `sudo bash $S status`
- オーナーの利用者: `python3 -I /usr/local/lib/sr-srimg/srimg-autorun.py status`

表示するもの: 事前承認、使った起動と予約した素材、凍結の有無、最後に記録された利用枠。追加の購入の設定は、道具からは確かめられない。
