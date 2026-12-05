# 閲覧用の zip の自動の受け渡し（srdemo 版 6）— 導入と取り消しの手順

> **状態: 試作。WSL には入れていない。** 設置・有効化・jail の再起動・事前承認は、オーナーが WSL の root で行う操作で、Claude は行わない。
> 規則は `docs/MVP_SPEC.md` §7.1 の「閲覧用の zip の自動の受け渡し」。

## 0. しくみ

```
オーナー（一度だけ、root）: apply → smoke → approve-study → （jail の再起動）→ enable
Claude（毎回、jail）      : 研究版を作る → 品質の検査 → 閲覧用の zip → srdemo の点検 → /srv/sr-demos/outbox/<研究のフォルダ>/ に置く → .ready を書き換える
service（合図か 2 分ごと、オーナーの利用者・sudo なし・通信なし）:
                            事前承認・期限・型・上限・持ち主・リンクでないことを確かめる
                            → フォルダの fd から 1 段ずつ、リンクを通らずに開き、同じバイトを自分の場所（~/.local/state）の一時ファイルへ写して SHA を取る
                            → その一時ファイルを点検（届け先には、まだ何も置かない）→ 届け先の一時ファイルへ写し、SHA が同じことを確かめて hard link で置く
                            → /srv/sr-demos/status/ に記録（Claude が読む）
オーナー                  : Windows の Downloads\sr-demos の zip を開いて評価するだけ
```

- srdemo 版 6 は `/usr/local/bin/srdemo`（root の持ち物）。版 5 の `get`・`--check-zip`・`selftest-windows` も、そのまま使える。
  - Ubuntu では `~/bin` が `/usr/local/bin` より先なので、`~/bin/srdemo`（版 5）があると、手で打つ `srdemo` は版 5 のまま。
  - `apply --retire-home-bin` で `~/bin/srdemo` を `~/bin/srdemo.v5` に別名にすると、`srdemo` が版 6 になる（上書きしない）。
  - 自動の受け渡しは、版 6 を絶対パスで動かすので、PATH に関係しない。
- 受け渡しのフォルダは 2 つ。jail には drop-in の bind で見せる。
  - `outbox`: Claude が書き、オーナーの service は読むだけ。中身はデータとしてだけ読む。
  - `status`: service が書き、Claude は読むだけ。
- 事前承認とスイッチは `/etc/sr-demos`（root の持ち物）、届けた記録は `~/.local/state/srdemo-auto`（オーナーの利用者）。Claude からは見えず、書けない。

## 1. 導入（オーナー、root、一度だけ）

Claude が束（srdemo 版 6・unit・timer・path unit・jail の drop-in・設置の道具・SHA256SUMS）の場所と、2 つの SHA-256 を知らせる。

```bash
B=<束のフォルダ>; S=/root/sr-demos-setup/srdemo-auto-setup.sh
sudo install -d -m 0700 /root/sr-demos-setup
sudo install -m 0700 "$B/srdemo-auto-setup.sh" "$S"
echo "<設置の道具の SHA-256>  $S" | sudo sha256sum -c -
sudo bash "$S" apply --bundle "$B" --expect <SHA256SUMS の SHA-256> --yes      # Windows の利用者が複数なら --win-user <名前>
sudo bash "$S" smoke                                                           # unit と同じ守りで selftest-windows・受け渡しのフォルダと記録の場所の確認・auto-status
```

`apply` は次を行う。

- グループ `sr-demos` を作り、オーナーと sr-designgen を入れる。
- srdemo 版 6 を `/usr/local/bin/srdemo` に入れる（PATH の解消）。
- 次のフォルダを作る。
  - `/srv/sr-demos/{outbox,status}`（2750）
  - `/etc/sr-demos/studies`
  - `~/.local/state/srdemo-auto`
  - Windows の `Downloads\sr-demos`
- unit と、届け先を書いた drop-in と、jail の drop-in を置く（有効にはしない）。

## 2. 研究ごとの事前承認（オーナー、root）

```bash
sudo bash "$S" approve-study --folder mkstudy-2026-12 --profile research-view --not-after 2026-12-31T14:59:59Z --max-deliveries 20 --yes
```

- 届ける数の上限は 1〜200。試す数（点検で断った物を含む）の上限は、その 2 倍。
- 期限は今から 90 日以内。

## 3. 有効にする（オーナー、root）

```bash
sudo systemctl restart sr-jail-claude.service       # jail の Claude に受け渡しのフォルダを見せる（Remote Control が 1 回切れる）
sudo bash "$S" enable --yes                          # スイッチを入れ、path unit と timer を有効にする
```

## 4. 毎回の流れ（オーナーの操作なし）

- Claude: `python3 -I srdemo-handoff.py <研究のフォルダ>/<名前>view….zip`。点検を通った物だけを置き、合図を書き換える。
- service: 合図を受けて（取りこぼしても 2 分以内に timer で）届ける。
- 結果は `/srv/sr-demos/status/<研究のフォルダ>__<zip 名>.json` に残る。状態は次の 3 つ。
  - `delivered`
  - `rejected`（点検で断った。理由つき）
  - `limit`（上限）

## 5. 取り消しと停止（オーナー、root）

```bash
sudo bash "$S" revoke-study --folder <研究のフォルダ> --yes   # その研究の事前承認を取り消す（.revoked として残す）
sudo bash "$S" disable --yes                                  # path unit・timer を止め、スイッチを切る
sudo bash "$S" uninstall --yes                                # 完全に外す（記録と届けた zip は残す）→ jail を再起動
```

## 5.5 実機の初回の設置で分かったこと（2026-12-05）

- **jail の検査（`scripts/sales-design-capture/jail/probe.py`）が、受け渡しのフォルダを許していなかった。** jail は `/srv` に知らないフォルダがあると `SRV_NOT_EMPTY` で起動を断る。
  - 許すのは次の 4 つだけ。そのほかの隔離の検査は変えていない。
    - `/srv/sr-srimg/requests`（読み書き）
    - `/srv/sr-srimg/results`（読むだけ）
    - `/srv/sr-demos/outbox`（読み書き）
    - `/srv/sr-demos/status`（読むだけ）
  - あわせて、それぞれの mount の読み書きの別も確かめる。
  - 実機の `/usr/local/lib/sr-jail/probe.py` は、オーナーがこの形に直した。リポジトリの `probe.py` も同じ内容にそろえた（`admin.sh` の入れ直しで古い形に戻らない）。
- **srdemo 版 6 の `auto-status` が、初回の設置の直後に 1 で終わった。**
  - 原因: 届けた記録のフォルダ（`~/.local/state/srdemo-auto/delivered`）が、最初の受け渡しの回まで無い。そのため `find` が失敗し、`pipefail` と `set -e` で `auto-status` が 1 で終わる。その結果、`smoke` が止まった。
  - 実機の対応: 同じ記録のフォルダ（seen・delivered・tried・stage、0700、ioda0）を先に作り、`smoke` を全部通した。設置済みの版 6（`417a58f2…`）は入れ直していない。
  - 源の修正: フォルダが無ければ「（まだありません）」と出す。回帰の試験を 1 件足した。
  - 今後の新しい設置では、修正した束 `bundle-v6-20261205b` を使う。
    - SHA256SUMS: `11e8479e…`
    - srdemo-sync-v6.sh: `05275e56…`
    - 設置の道具・unit は前と同じ。
## 6. 守っていること

| オーナーの条件 | どう守るか |
|---|---|
| 点検の前に渡さない | 点検（版 5 の `validate_zip`）は自分の場所の写しで行い、通った後にだけ、届け先に書く（点検の前のバイトは届け先に入らない） |
| 差し替え・リンク・FIFO | 受け渡しのフォルダは、フォルダの fd から 1 段ずつ、リンクを通らず・待たずに開く。普通のファイルで、持ち主が受け渡しの利用者で、大きさの上限の中の物だけ |
| 点検した物 = 渡した物 | 1 回だけ読んだバイトの SHA を、点検・届け先の一時ファイル・置いた物・記録のすべてで照合する。置くのは点検の後に作った、同じ SHA の一時ファイルの hard link |
| 上書きしない | hard link は、既にある名前を必ず断る。`-2` などで置き、同じ SHA なら増やさない |
| Downloads\sr-demos の外に書かない | 届け先は設置のときに決めた 1 か所。unit の `ReadWritePaths` も、そこと記録の場所だけ |
| 外への送信・公開をしない | unit で `PrivateNetwork=yes`（通信の手段が無い） |
| 任意のコマンドを動かさない | 受け渡しのフォルダの中身は、データとして読み、点検するだけ |
| 承認の範囲と期限 | 研究のフォルダ・型・期限・届ける数の上限（root の持ち物のファイル。他人が書けるファイルは無視する） |
| 重複と際限の無いファイル | 同じ SHA は二度試さない。研究ごとに、届ける数と試す数の上限 |
| Claude が実行のコードと承認を変えられない | srdemo は `/usr/local/bin`（root）、事前承認は `/etc/sr-demos`（root）、記録はオーナーの HOME |
