# 閲覧用の zip の自動の受け渡し（srdemo 版 6）— 導入と取り消しの手順

> **状態: 試作。WSL には入れていない。** 設置・有効化・jail の再起動・事前承認は、オーナーが WSL の root で行う操作で、Claude は行わない。
> 規則は `docs/MVP_SPEC.md` §7.1 の「閲覧用の zip の自動の受け渡し」。

## 0. しくみ

```
オーナー（一度だけ、root）: apply → smoke → approve-study → （jail の再起動）→ enable
Claude（毎回、jail）      : 研究版を作る → 品質の検査 → 閲覧用の zip → srdemo の点検 → /srv/sr-demos/outbox/<研究のフォルダ>/ に置く → .ready を書き換える
service（合図か 2 分ごと、オーナーの利用者・sudo なし・通信なし）:
                            事前承認・期限・型・上限・持ち主・リンクでないことを確かめる
                            → 届け先の中の自分の一時ファイルへ読む → 元と SHA を照合 → その一時ファイルを点検 → 同じ一時ファイルを hard link で置く
                            → /srv/sr-demos/status/ に記録（Claude が読む）
オーナー                  : Windows の Downloads\sr-demos の zip を開いて評価するだけ
```

- srdemo 版 6 は `/usr/local/bin/srdemo`（root の持ち物）。版 5 の `get`・`--check-zip`・`selftest-windows` も、そのまま使える。
  - `~/bin/srdemo`（版 5）が PATH の先にあれば、手で打つ `srdemo` は版 5 のまま。手で使うのは同じで、自動の受け渡しは版 6 の絶対パスで動く。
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
sudo bash "$S" smoke                                                           # unit と同じ守りで selftest-windows を 1 回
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

## 6. 守っていること

| オーナーの条件 | どう守るか |
|---|---|
| 点検の前に渡さない | 点検（版 5 の `validate_zip`）が通った後にだけ置く |
| 点検した物 = 渡した物 | 届け先の中の自分の一時ファイルを点検し、その同じファイルを hard link で置く（読んだ後に、元と SHA も照合） |
| 上書きしない | hard link は、既にある名前を必ず断る。`-2` などで置き、同じ SHA なら増やさない |
| Downloads\sr-demos の外に書かない | 届け先は設置のときに決めた 1 か所。unit の `ReadWritePaths` も、そこと記録の場所だけ |
| 外への送信・公開をしない | unit で `PrivateNetwork=yes`（通信の手段が無い） |
| 任意のコマンドを動かさない | 受け渡しのフォルダの中身は、データとして読み、点検するだけ |
| 承認の範囲と期限 | 研究のフォルダ・型・期限・届ける数の上限（root の持ち物のファイル。他人が書けるファイルは無視する） |
| 重複と際限の無いファイル | 同じ SHA は二度試さない。研究ごとに、届ける数と試す数の上限 |
| Claude が実行のコードと承認を変えられない | srdemo は `/usr/local/bin`（root）、事前承認は `/etc/sr-demos`（root）、記録はオーナーの HOME |
