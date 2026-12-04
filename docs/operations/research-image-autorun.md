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

Claude が、束（runner・srimg v2.1・unit・drop-in・設置の道具）の場所と、`SHA256SUMS` の SHA-256 を知らせる。

```bash
B=<束のフォルダ>; S=$B/srimg-autorun-setup.sh
sudo bash $S check --bundle $B --expect <SHA256SUMS の SHA-256>      # 読むだけ
sudo bash $S apply --bundle $B --expect <SHA256SUMS の SHA-256> --yes
```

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

- 上限と期限は、その研究の例外を超えない値にする。MKSTUDY-2026-12 は 39 素材・78 回・2026-12-31 まで。
- 期限は今から 90 日以内にする。runner は、同じ接頭辞の手動と自動の承認のすべてから、使った起動と予約した素材を数える。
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

srimg が止まると、runner はその研究を凍結する（時間切れを含む）。凍結すると、次の依頼を拾わない。原因を確かめてから、オーナーの利用者で次を打つ。

```bash
python3 -I /usr/local/lib/sr-srimg/srimg.py ack-halt --approval <承認 ID> --confirm <承認 ID> --auto-store /srv/sr-srimg/results
python3 -I /usr/local/lib/sr-srimg/srimg-autorun.py unfreeze --study <研究 ID> --confirm <研究 ID>
```

## 6. 取り消しと停止（オーナー、root）

```bash
sudo bash $S revoke-study --study <研究 ID> --yes     # その研究の事前承認を取り消す（.revoked として残す）
sudo bash $S disable --yes                            # timer を止め、スイッチを切る
sudo systemctl stop sr-srimg-autorun.service          # 動いている 1 件も止める（台帳には中断として残る）
```

完全に外すとき:

1. `disable` を打つ。
2. 次を消し、`daemon-reload` してから jail を再起動する。
   - `/etc/systemd/system/sr-srimg-autorun.{service,timer}`
   - `/etc/systemd/system/sr-jail-claude.service.d/sr-srimg.conf`
   - `/usr/local/lib/sr-srimg`
3. `/etc/sr-srimg` と `/srv/sr-srimg` は記録として残す（消すかはオーナーの判断）。

## 7. 状態を見る

- オーナー（root）: `sudo bash $S status`
- オーナーの利用者: `python3 -I /usr/local/lib/sr-srimg/srimg-autorun.py status`

表示するもの: 事前承認、使った起動と予約した素材、凍結の有無、最後に記録された利用枠。追加の購入の設定は、道具からは確かめられない。
