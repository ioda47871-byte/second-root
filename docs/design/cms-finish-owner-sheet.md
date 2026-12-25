# お客様用 CMS の仕上げの試験（オーナー用）

- 作成: 2026-12-25。詳しい手順の控えは [`delivery-verification-pack.md`](delivery-verification-pack.md)。
- **この紙は承認ではありません。** A と C には、始める前にオーナーの承認が要ります。
- 場所は、架空のお店の試験用サイトだけです。お客様のサイトと secondroot.jp には影響しません。
- 目安は合計 1 時間半ほどです（A 30 分、B 30 分、C 30 分。見積もりで、まだ計っていません）。別の日に分けても構いません。

| アドレス | 何か |
|---|---|
| `https://sr-cms-trial-autocare.pages.dev/` | 試験用サイト |
| `https://sr-cms-trial-autocare.pages.dev/admin/` | 試験用サイトの CMS |

## 守ること

- パスワードは、パスワード管理アプリにだけ入れます。チャットに書かず、画面写真にも写しません。
- 写真は、お店・人・車のナンバーが写っていないものを使います。
- うまくいかないときは、続けずに画面の写真を Claude に送ってください。**前の公開内容は残ります。**

## A. 準備（パソコン）

**先に承認が要ります: 試験用のログインの部品と、試験用サイトの更新**

### A1. ログインの部品を新しくする（1.0.2 → 1.5.0）

1. GitHub の `sr-cms-trial/sveltia-cms-additions` を開き、`package.json` を開きます。
2. 鉛筆の印（Edit）を押し、`"@sveltia/cms-additions"` の行の `1.0.2` を **`1.5.0`** に変えます。**ほかの行と、ほかのファイルは変えません。**
3. **Commit changes** を押します（`main` に直接）。
4. Cloudflare の **Workers & Pages → `sveltia-cms-additions` → Deployments** で、新しい版が成功するのを待ちます。
5. 試験用サイトの CMS に、管理者（`trial-admin`）で**今までのパスワードのまま**入れるか見ます。入れなければ止めて、写真を送ります。**Start Over は押しません。**

### A2. 試験用サイトを更新する

1. `cms-update-20261225.zip` を展開します。
2. GitHub の `sr-cms-trial/sr-cms-trial-autocare` を開き、**Add file → Upload files** を選びます。展開した**中身を全部まとめて**ドラッグします。
   - 中身は `.pages.yml`・`README.md`・`admin`・`build.mjs`・`lastmod.mjs`・`site`・`site.config.json`・`tests` です。
   - `.pages.yml` が見えないときは、エクスプローラーの「表示」→「隠しファイル」にチェックを入れます。
3. 画面のファイルの数が **22** か見ます。`content` と `media` が**無い**ことも見ます。違えば止めます。
4. **Commit directly to the main branch** を選んで **Commit changes** を押します。
5. Cloudflare の **Workers & Pages → `sr-cms-trial-autocare` → Deployments** で、一番上が **Success** になるのを待ちます。**Failed なら、ここで止めて**写真を送ります。Success になるまで CMS で保存しません。

### A3. 試験用の利用者を作る

試験用サイトの CMS に、管理者（`trial-admin`）で入ります。**Administration → Users → Add User** で、次の 3 人を作ります。GitHub username と Email は空のままにします。仮パスワードは 1 回しか出ないので、すぐにパスワード管理アプリに入れます。

| 名前 | 役割（Role） | 何の役か |
|---|---|---|
| `backup-admin` | admin | 2 人目の管理者 |
| `shop-editor` | editor | お店のスタッフ |
| `shop-viewer` | viewer | 見るだけの人 |

## B. お店のスタッフとして使う（iPhone の Safari）

先に「設定 → カメラ → フォーマット → **高効率**」にして、写真を 2 枚撮ります（iPhone の標準の形式、HEIC）。終わったら設定を戻して構いません。

| ☐ | すること | 合格の目印 |
|---|---|---|
| ☐ | B1. CMS に `shop-editor` で入り、自分のパスワードに変える（16 文字以上） | 入れる。**Administration が出ない** |
| ☐ | B2. 施工実績を 1 件追加。車種「架空車 タイプ21」、写真 1 枚 | 保存でき、数分でサイトに出る |
| ☐ | B3. もう 1 件追加。車種「架空車 タイプ22」、いま撮った 2 枚 | 保存でき、写真が正しい向きで出る |
| ☐ | B4. お知らせを 1 件追加。日付は「**今日**」のボタン。**朝 9 時より前**だと、直した所を確かめられます | 日付が今日になっている |
| ☐ | B5. 「タイプ21」の公開をオフにして保存 | サイトから消える |
| ☐ | B6. 「タイプ22」を削除 | サイトから消える |
| ☐ | B7. 新しい 1 件に写真 4 枚で保存。続けて 5 枚目を足してみる | 4 枚は出る。5 枚目は止められる |

## C. 困ったときの備え（パソコン）

**先に承認が要ります: 試験用の利用者の停止・削除・パスワードの再設定と、CMS を使えるアドレスの設定**

| ☐ | すること | 合格の目印 |
|---|---|---|
| ☐ | C1. 別のブラウザで `shop-viewer` で入り、記事を 1 文字変えて保存してみる | 保存できない |
| ☐ | C2. 管理者の画面で `shop-viewer` を **Disable** → 別のブラウザで操作する | すぐ使えなくなる |
| ☐ | C3. 管理者の画面で `shop-editor` を **Reset Password** → iPhone で操作する | サインアウトされ、新しい仮パスワードで入れる |
| ☐ | C4. **Administration → Domains** を見る | `sr-cms-trial-autocare.pages.dev` の 1 行だけ。ほかの行があれば写真を送る |
| ☐ | C5. **Sign-in methods** を見る（変えない） | 「Allow signing in with GitHub」がオフ |
| ☐ | C6. わざと壊れた記事を入れる（下の手順） | 公開は失敗するが、**サイトは前のまま** |
| ☐ | C7. 前の公開に戻し、また最新に戻す（下の手順） | 戻る・また進む |

**C6 の手順**
1. GitHub の試験用の場所で `content/works/` を開き、**Add file → Create new file** を選びます。名前は `broken-test.json` です。
2. 次の 1 行を貼って Commit します。

   ```json
   {"id": "broken-nophoto", "vehicle": "架空車 写真なし", "service": "手洗い洗車", "photos": []}
   ```

3. Cloudflare の Deployments が **Failed** になったら、試験用サイトを開きます。前と同じなら合格です。
4. GitHub で `broken-test.json` を削除（**Delete file**）して Commit し、**Success** になるのを見ます。**ここまで必ず行います**（残すと、次の保存も公開されません）。

**C7 の手順**
1. Cloudflare の Deployments で、1 つ前の **Success** の行の「⋯」→ **Rollback to this deployment**。
2. サイトが前の内容になったのを見て、一番新しい **Success** の行で同じ操作をして最新に戻します。

## 終わったら

Claude に「A・B・C の結果」として、合格しなかった番号と画面の写真を送ってください。全部合格なら「全部合格」だけで構いません。Claude が記録に写します。

試験用の利用者を残すか消すかは、その後で決めます。

## 更新ファイルの控え（Claude 用）

- 更新: `cms-update-20261225.zip`（22 ファイル。追加 6・変更 16・削除なし）sha256 `912629243ccc41a14506d4549277a62fff57c2925f27508224a954c307dec3ab`
- 元に戻す: `cms-rollback-20261225.zip`（16 ファイル）sha256 `08b61904058a45409696de7cc7dd7b82140d77f578130eef6670f9d210f2d2ba`。使うのは、A2 が Failed になって Claude が頼んだときだけ。試験用サイトだけを戻し、ログインの部品は戻さない。
- 基準は 2026-11-28 の試験用サイトの状態を `acd740b3` から作り直したもの（実物の repo は Claude から読めない）。重ねた状態・戻した状態の両方で、構築と付属の試験 8 件に合格。
- CMS 本体 5.22.0 をローカルで動かして確かめたこと（iPhone 13 の画面、WebP を自分で作れないブラウザの再現、位置情報つき 4032×3024 の写真）: 3 枚つきの新規、同じ名前で違う写真（両方残る）、編集、非公開、削除、日付の境目 11 件。保存された写真は 1920×2560 の WebP で Exif なし。CSP の違反 0。
- ログインの部品 1.0.2 → 1.5.0 をローカルの Workers で予行: 管理者・編集者・セッション・許可したアドレスが残り、同じパスワードで入れた。GitHub とのつなぎ、HEIC、実機の Safari、Cloudflare での構築は、この試験で初めて確かめる。

## この紙に入れていないもの（詳しい控えにあります）

- iPhone の Brave での保存、公開までの時間の計測、GitHub に残る写真の位置情報の検査
- LINE 公式アカウントの試験
- お客様名義のアカウントでの設定（最初のお客様と一緒に確かめます）
