# Codex reviewer（方式 A）— Protected Scope 試作

Crosswalk タスク #ht9cb3、仕様 `codex-prototype-spec.md` v1、設計 `codex-environment.md` v3。

**試作です。** どこにも設置されておらず、既存の unit・timer・スクリプトから呼ばれません。`launch.sh run` は必ず
`PROTOTYPE_NO_RUN` で止まります。実 Codex、実 Crosswalk、実キー、WSL への設置は、後のゲート（T2〜T5）で別に承認を得ます。
既存の worker、jail、timer、認証、設定は何も変えていません。

## 構成

| ファイル | 役割 |
|---|---|
| `scripts/codex-review/guardian.py` | root の見張り役。ロックの取得、fd store への受け渡し、payload の起動、後片付け |
| `scripts/codex-review/seal_exec.py` | payload がロックを手放せないようにする seccomp ラッパー |
| `scripts/codex-review/gateway.py` | Crosswalk のキーを持つ唯一のプロセス（別ユーザー）。実行ごとに固定した 4 つのツールだけを提供する |
| `scripts/codex-review/relay.py` | Codex の stdio MCP とゲートウェイのソケットをつなぐ中継 |
| `scripts/codex-review/plan.py` | systemd-run の引数と実行仕様を組み立てて表示するだけ（起動しない） |
| `scripts/codex-review/launch.sh` | オーナーの入口（verify / set-key / plan / recover。run は無効） |
| `scripts/codex-review/install.sh` | 承認済み commit の git オブジェクトから release を置く（試作では実行しない） |
| `scripts/codex-review/manifest.py`・`MANIFEST.sha256` | release の内容と SHA-256 の一覧 |
| `scripts/codex-review/config/*` | Codex の設定、requirements、AGENTS.md、接続テストのプロンプト |

## R-01: ロックの寿命 ≥ すべての payload の寿命

worker 側（`imagefirst-pilot.sh`、`imagefirst-autostart.sh`、`cycle.sh`）は変更しません。これらは今までどおり
`autostart.lock` と `cycle.lock` に `flock -n` をかけ、レビュー中は busy で終わります。

見張り役は、ロックを O_RDONLY|O_NOFOLLOW|O_CLOEXEC で開いて LOCK_EX|LOCK_NB で取ります。順番は pilot と同じです。
全部取れなければ何もせずに終わり、取得後にパスと inode の一致を確かめます。そのうえで、**同じ open file description**
を次の 2 か所に持たせます。

- **L1（systemd の fd store）**: payload を起動する前に `FDSTORE=1` で systemd に渡し、`NFileDescriptorStore` で
  受け取りを確認します。systemd はユニットが dead になるまで（cgroup が空になった後まで）記述子を持ち続けます。
  見張り役が SIGKILL されても解放されません。
- **L2（payload 自身）**: すべての payload に読み取り専用で継承させます。`seal_exec.py` の seccomp が、その記述子に
  対する flock・close・close_range・dup2/dup3 の上書き・F_SETFD・FIOCLEX・pidfd_getfd を EPERM にします。
  カーネルは、最後の保持者が終了したときにしかロックを外しません。

flock は open file description 単位なので、どちらか一方が残っていればロックは保持されます。

### 限界（未解決として明記）

- **L1 は未検証です（T1 未実施）。** この試作の否定テストでは、systemd の fd store の代わりに `holder.py`
  （subreaper として子孫が全部消えるまで記述子を持つ）を使っています。本物の systemd 255 で、transient unit の
  `FileDescriptorStoreMax`、`NotifyAccess=main` からの `FDSTORE=1`、dead 状態での解放の時期を確かめていません。
- **L2 の抜け道: sendmsg(SCM_RIGHTS)。** payload の外のプロセスへ記述子の写しを渡され、その外側で LOCK_UN される
  と、L1 を含めてロックが外れます（同じ open file description のため）。対策は、payload から外部の UNIX ソケットへ
  到達できないようにすることです（bwrap の許可リストでパスのソケットは見えません）。ただし jail と netns を共有する
  ため、抽象ソケットは残ります。payload での `socket(AF_UNIX)` 禁止は、Codex の動作に影響しうるので未実装・未検証です。
- 例外を 1 つ明記します。SIGKILL 後に D 状態（割り込み不可の待ち）のまま残ったプロセスは、ユーザー空間のコードを二度と
  実行できません。systemd が final-sigkill の後に unit を failed にしても、payload のコードが動くことはありません。
- 手動の worker（jail の中の sr-designgen が動かす run.sh や design-image-poc.sh）は、ロックを取らないので排他の対象外です。
  運用条件で止めます（起動前の確認でそれらしいプロセスがあれば起動しない、resource preflight、Claude はレビュー中に始めない）。

## 方式 A（R-02/R-03）

- Codex にキーは渡しません。キーは別ユーザーのゲートウェイだけが持ち、見張り役から pipe で受け取ります
  （argv、環境変数、ファイルには置きません）。systemd では `LoadCredential` のファイルを見張り役が読んで pipe に書きます。
- Codex に見えるツールは `cw_read_charter`、`cw_read_file(path)`、`cw_read_task`、`cw_post_result(brief, body)` の 4 つです。
  スペース、タスク、ファイル一覧、宛先、agent 名、upstream は設定で固定され、Codex からは指定できません。
- 結果の投稿は出力専用スペースに 1 回だけです（冪等キーは run_id）。同じ本文なら最初の応答を返し、違う本文は拒否します。
  本体スペースへの保存とタスクの done は ChatGPT かオーナーが確認後に行い、Codex には権限がありません。
- トークンらしい文字列のフィルタは補助です。漏えいを完全に防ぐものではありません。
- Codex 自身の ChatGPT 認証（auth.json）の保護、0.159.0 での requirements と sandbox の実効性、ネットワーク遮断は
  **未検証**です（T2、別承認）。

## R-04: 信頼の起点

オーナーが GitHub で確認した develop の 40 桁 SHA と、その commit の `MANIFEST.sha256`（PR でレビュー済み）が起点です。
`install.sh` は、root の管理用 clone の HEAD がその SHA であることを確かめます。各ファイルは作業ツリーではなく
**git オブジェクト**から取り出し、マニフェストと照合します。Codex 本体は、`imagefirst-autorun-setup.sh` が
既に固定している SHA-256 と一致したものを 0711 で写します。release は新しいディレクトリとして置き、`current` を
原子的に切り替えます。古い release は残すので、`--rollback` は検証して `current` を戻すだけです。

## テスト（T0。すべてダミー）

`npx vitest run tests/unit/codex-review/` — 偽の Codex、模擬 Crosswalk（127.0.0.1）、偽のキー（canary）、
一時ディレクトリのダミーロック、fd store の代役（holder.py）を使います。本物の GitHub、Crosswalk、systemd、
`/var/lib`、worker のロックには触れません。
