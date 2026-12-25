# 実環境の検証パック（P0-E: CMS・納品・LINE）

- 位置づけ: Issue #380（DEV-380）の続き。**社内の計画書**。架空の店の実環境（試験用 Organization `sr-cms-trial`、Cloudflare Pages の `sr-cms-trial-autocare`、Sveltia CMS + Additions）で**まだ実施していない試験**を 1 冊にまとめ、オーナーの作業の回（セッション）に分けた。お客様の名前は書かない。最初の実案件は「**実案件 A（自動車施工店）**」と呼ぶ。
- 作成: 2026-11-30〜12-01。元にしたもの: origin/develop `bfa9afb7` の [`delivery-services-status.md`](delivery-services-status.md)（以下「現状」）・[`line-official-account-standard.md`](line-official-account-standard.md)（以下「LINE 標準」）・[`cms-live-trial-results.md`](cms-live-trial-results.md)（以下「記録」）・[`cms-additions-trial-steps.md`](cms-additions-trial-steps.md)（以下「試験手順」）・[`cms-incident-recovery.md`](cms-incident-recovery.md)・[`cms-delivery-standard.md`](cms-delivery-standard.md)・[`cms-meeting-brief-2026-11-30.md`](cms-meeting-brief-2026-11-30.md)、非公開の `~/second-root-trial/evidence/results.md` と統合 ZIP の説明（読むだけ）。
- **この文書を作るために外部の操作はしていない**（deploy・サインイン・アカウントの作成や変更・ZIP の適用・実環境への設定はゼロ）。外から読んだのは公式の文書の頁だけ（§8）。
- **この文書は承認ではない**。各セッションに要る承認は §1 に書いた。承認が出るまで、そのセッションは始めない。

> **2026-12-25**: オーナーが行う試験は、短くまとめた [`cms-finish-owner-sheet.md`](cms-finish-owner-sheet.md) を先に見る。この文書は詳しい手順の控え。統合 ZIP は日付の直しを含む版に作り直すので、下の sha256 `f85e9d3a…` の ZIP は使わない。

## 0. 要点

1. 残りの試験は **3 つのセッション**に分けた。順番は **セッション 1（CMS の実機・今の構成のまま）→ セッション 2（統合 ZIP の適用と公開の検査）→ セッション 3（LINE、試験用アカウント）**。
2. 依頼の例（ZIP を最初に当てる）と順番を入れ替えた。理由: 統合 ZIP の状態は「**CMS の実機の試験が終わるまで当てない**」（ZIP の `manifest.json` の status、`はじめにお読みください.md`、オーナーの方針）。ZIP を先に当てると、管理者で成功した 2026-11-28 の状態と比べられなくなる。代わりに、実案件 A が実際に使う構成（ZIP の後）でも editor の iPhone の保存と HEIC をもう一度確かめる（2-7）。**ZIP を先にしたい場合はオーナーが決める**（そのときはセッション 1 の試験を ZIP の後の状態で行い、比べる基準が 2026-11-28 ではなくなることを記録に書く）。
3. 優先の印: **【A】実案件 A が初日から使う**（editor の保存・HEIC・Safari・権限・失敗と戻し・CSP と noindex・問い合わせの欄）。**【B】実案件 A で起きうる**（Brave・所要時間・原本の検証）。**【C】実案件 A では使わない見込み**（Pages CMS との両立）。
4. Claude ができるのは**読むだけの確認**（公開 URL への `curl -sI`、`live-trial-measure.ts` の `wait`・`images`・`originals`、手元の ZIP の sha256）と、記録を repo の文書に写す PR。サインイン・保存・設定・ZIP の適用はすべてオーナー。
5. 時間がなければ最低限: 1-1・1-2・1-3・1-6・1-8・（承認が出れば）2-1〜2-7。これで「お店の人が iPhone で写真つきの施工実績を出せる、失敗しても前のサイトが残る、店の頁に CSP と noindex が付く」が実環境で言える。

### セッションの一覧

| # | 中身 | 目安（見積） | 要る承認 | オーナーが要る理由 |
|---|---|---|---|---|
| 1 | CMS の実機（試験用の利用者、editor の iPhone Safari・Brave、HEIC、権限、非表示・削除、複数写真、構築の失敗と復旧、Rollback、所要時間、Additions の Domains とサインインの方法） | 2〜3 時間 | ① 試験用サイトの操作の開始の合図（オーナー自身の試験の範囲）／② **セキュリティ設定の変更の承認**（1-11 の Additions の Domains・GitHub でのサインイン無効、1-6 の利用者の無効化・削除・パスワードの再設定（editor の再設定と、任意の主の管理者 `trial-admin` の再設定）、1-13 の後片付け） | Additions の admin・試験用の利用者のパスワード、iPhone、GitHub・Cloudflare の画面はオーナーだけが持つ |
| 2 | 統合 ZIP の適用と公開の検査（sha256、1 commit で上げる、`/works/<ID>/`・404、`_headers` の CSP と noindex、robots・sitemap、管理画面がまだ動くか、新しい CMS の欄、戻し方） | 1〜1.5 時間 | **「CMS統合ZIPの実環境適用」の個別承認**（必須）。301 の試験（2-11）を行うなら別に **セキュリティ設定の変更の承認**（Cloudflare のアカウント単位の Bulk Redirects、試験用のドメイン）。既定は 2-11 を行わない。**条件つき**: 2-2 の構築が失敗したら、repo を ZIP の前の版に戻すこと（2-10）に**別の承認**。終わりの後片付け（2-12）で試験用の利用者を無効化・削除するなら**セキュリティ設定の変更の承認** | 試験用 repo への commit とCloudflare の画面はオーナーの口座 |
| 3 | LINE 公式アカウント（**試験用アカウントだけ**: 開設、あいさつ・応答、写真の受け取り、友だち追加 URL と QR、チャットと数、権限の招待と削除、CMS の LINE の欄） | 1〜1.5 時間 | **外部アカウントの新規作成の承認**（オーナー名義の試験用のビジネス ID・ビジネスマネージャーの組織・LINE 公式アカウント。3-5 の招かれる側の作業用 LINE がまだ無ければ、それも）／**セキュリティ設定の変更の承認**（権限管理でメンバーを招待・削除）。3-6 はセッション 2 の後 | ビジネス ID・SMS の認証・LINE のアプリはオーナーの端末と名義 |

**どのセッションでも承認されていないもの**: お客様（実案件 A を含む）のアカウントの作成・変更・サインイン（GitHub・Cloudflare・Google・LINE・ドメイン）。実案件 A の repo・サイトへの操作。架空の店での Google ビジネスプロフィール・Search Console・独自ドメインの購入。問い合わせフォーム（段階 2）。

## 1. 承認の区分

| 区分 | 何か | 誰が・どう | この文書で |
|---|---|---|---|
| 個別承認「**CMS統合ZIPの実環境適用**」 | `integrated-update.zip`（sha256 `f85e9d3a4eb819968558a32fb0057ae098d89f7d192d84bb2b025f013b13caa5`、20 ファイル、追加 6・変更 14・削除なし、`content/`・`media/` を含まない）を試験用 repo `sr-cms-trial/sr-cms-trial-autocare` の `main` に上げること | オーナーが明示して承認し、オーナーが上げる | セッション 2 の前提。**未承認・未適用**（2026-11-30 に Claude が手元の ZIP の sha256 が上の値と一致することだけを確かめた） |
| セキュリティ設定の変更 | Additions の Administration（Domains・Sign-in methods）、利用者の無効化・削除・パスワードの再設定、GitHub App の範囲、Cloudflare のアカウント単位の設定（Bulk Redirects・ドメイン）、LINE の権限管理 | 項目ごとにオーナーが承認し、オーナーが操作する | 1-6・1-11・2-11・3-5 |
| 外部アカウントの新規作成（オーナー名義・試験用） | 試験用の LINE ビジネス ID・ビジネスマネージャーの組織・LINE 公式アカウント。3-5 の招かれる側の作業用 LINE（メールのログインを設定済み）がまだ無ければ、その作成も | オーナーが承認し、オーナーが作る | 3-1・3-5 |
| お客様のアカウントの作成・変更 | 実案件 A を含む全てのお客様の口座 | **承認されていない** | どのセッションにも入れない |
| 試験用サイトの通常の操作 | 試験用の利用者での保存、施工実績の追加・非表示・削除、試験用 repo の壊れたファイルの作成と削除、Cloudflare の Rollback（試験用プロジェクトだけ） | オーナー自身の試験の範囲。セッションの開始時にオーナーが合図する | セッション 1・2 |

Claude の側の境界（[`claude-autonomy.md`](../operations/claude-autonomy.md) §3）: 公開 URL を読むことと、手元のファイルを読むことだけ。試験用 repo は Claude の token では読めない（非公開、記録の準備の行）ので、原本の検証はオーナーが渡した ZIP で行う。

## 2. 共通の決まり

### 2.1 秘密

- `ADMIN_SECRET`・パスワード（仮パスワードを含む）・LINE の SMS のコード・招待の URL は、**チャット・ファイル・スクリーンショット・GitHub に書かない**。パスワード管理アプリにだけ入れる。撮影の前に入力欄が空か伏せ字かを見る（試験手順の「秘密の扱い」）。
- Additions の Worker の URL（`workers.dev` のホスト名）は公開の文書に新しく書かない。この文書でも書かない。

### 2.2 記録の仕方（全ての試験で同じ）

1. オーナーは、非公開の記録 `~/second-root-trial/evidence/results.md`（または同じ形の手元のメモ）に、1 試験 1 行で書く。画面の写真は同じ場所の `screenshots/` に置く（公開の repo には上げない）。
2. 1 行の形（コピー用）:

   ```
   | 試験の番号 | 時刻（JST、開始–終了） | 端末・ブラウザ・利用者 | 操作 | 結果（成功/失敗/画面の文言そのまま） | commit SHA | deployment ID | メモ |
   ```

3. 終わったら Claude に「セッション N の記録」として、上の行を渡す（秘密を消してから）。Claude は**秘密・お客様の情報が無いことを確かめて**、[`cms-live-trial-results.md`](cms-live-trial-results.md) と [`delivery-services-status.md`](delivery-services-status.md) の印（(a)/(b)/(c)）を直す PR を作る。
4. 失敗したら、続けずにその時刻と画面の文言をそのまま書いて Claude に送る（Sveltia は約 2 MB ごとに分けて保存するので、途中まで保存されていないかを GitHub の Commits で見る）。

### 2.3 Claude の道具（読むだけ）

- `TOOL` = Second Root の checkout で `npx tsx experiments/pages-cms/live-trial-measure.ts`。サインインも書き込みもしない。
  - `TOOL wait --url URL --marker "<新しい文字>" --interval 10 --timeout 900`: 公開の頁にその文字が出るまでの時間（`elapsed_ms`）。
  - `TOOL images --url URL --min-images N`: 公開の頁の画像を全部取り、形式・大きさ・EXIF・GPS を判定。
  - `TOOL originals --repo <手元の展開>`: GitHub に保存された写真（原本）の形式と GPS。
- `curl -sI URL`: 応答のヘッダ（CSP・`x-robots-tag`）を読む。`URL` = `https://sr-cms-trial-autocare.pages.dev`。
- `wait` は**オーナーが保存を押す前に** Claude が始める必要がある。オーナーは保存の前に「保存します、新しい車種は ○○」と Claude に伝え、**Claude から「計測を始めました」と返事が来るまで保存を押さない**（どの試験の「Claude に一言」も同じ）。

## 3. セッション 1: CMS の実機（今の構成のまま、ZIP の前）

前提: 試験用サイトは 2026-11-28 の状態（Additions の統合更新 commit 377f71c の後、管理者で保存した 5709a4a まで。統合 ZIP は未適用）。Additions は 1.0.2。iPhone は 1 台。PC のブラウザ 1 つ。パスワード管理アプリ。

### 1-1 試験用の利用者を作る【A】

- **証明すること**: お店の 2 人目の管理者と編集者を、GitHub のアカウントなしで作れる。仮パスワードは 1 回だけ出る。
- **前提**: admin（`trial-admin`、2026-11-28 に作ったもの）でサインインできる。
- **オーナーが要るか**: 要る。admin のパスワードはオーナーだけが持つ。
- **オーナーの手順**:
  1. PC のブラウザで `https://sr-cms-trial-autocare.pages.dev/admin/` を開き、admin の名前とパスワード（パスワード管理アプリから貼る）で入る。
  2. 左のメニューの **Administration** → **Users** → **Add User**。
  3. 名前 `backup-admin`、Role **admin**、GitHub username は**空**、Email も空。作る。
  4. 画面に出た仮パスワードを、その場でパスワード管理アプリに入れる（チャット・メモ帳に貼らない）。
  5. 同じように `shop-editor`（Role **editor**）と `shop-viewer`（Role **viewer**）を作る。
  6. Users の一覧を撮る（パスワードが写っていないこと）。
- **期待する結果**: 3 人が一覧に出る。仮パスワードは作った直後に 1 回だけ出る。
- **記録**: 時刻、作った名前と Role、一覧の写真。
- **Claude が後で確かめられること**: なし（管理画面の中は Claude から見えない）。記録の写真の文言の確認だけ。

### 1-2 editor が iPhone の Safari で写真 1 枚・3 枚を保存【A】

- **証明すること**: お店の編集者の権限で、iPhone の標準のブラウザから写真つきの施工実績を出せる（今まで成功したのは admin・Brave だけ）。
- **前提**: 1-1 が終わっている。カメラロールに、店・人・車のナンバーが写らない写真が 3 枚以上ある（普段の「互換性優先」でも「高効率」でもよい。HEIC は 1-3 で別に）。
- **オーナーが要るか**: 要る。iPhone と editor のパスワード。
- **オーナーの手順**:
  1. iPhone の **Safari** で `https://sr-cms-trial-autocare.pages.dev/admin/` を開く。
  2. `shop-editor` と仮パスワードで入る。新しいパスワードを求められたら、パスワード管理アプリで 16 文字以上を作って入れる。
  3. 施工実績を 1 件追加する。車種の欄に**まだどこにも無い文字**（例「架空車 タイプ21」）を入れる。
  4. 保存を押す前に、Claude に「1-2a 保存します、車種は 架空車 タイプ21」と送る。**Claude から「計測を始めました」と返事が来るまで保存を押さない**。
  5. 写真を **1 枚**選び、保存を押す。保存が終わった表示（または失敗の文言）を撮る。
  6. 3〜5 をもう一度、車種「架空車 タイプ22」、写真 **3 枚**で行う。
  7. PC で GitHub の `sr-cms-trial/sr-cms-trial-autocare` → **Commits** を開き、新しい commit の SHA と「誰が保存したか（実行者）」を撮る。Cloudflare の **Workers & Pages** → `sr-cms-trial-autocare` → **Deployments** で新しい deployment の ID と Success を撮る。
- **期待する結果**: 2 回とも保存でき、commit の実行者が editor（`shop-editor`）、Cloudflare が自動で構築して公開の頁に新しい施工実績と写真が出る。
- **記録**: 各回の時刻・SHA・deployment ID・実行者・失敗なら文言。
- **Claude が後で確かめられること**: `TOOL wait` の `elapsed_ms`（1-5 に使う）、`TOOL images --url URL --min-images <前の枚数+4>` で新しい写真が WebP・EXIF/GPS なし・大きさ。

### 1-3 HEIC の写真（iPhone の Safari、editor）【A】

- **証明すること**: iPhone の「高効率」で撮った本物の HEIC が、アップロードの前に WebP に変わり、公開される（試験データの HEIC は偽物だった）。
- **前提**: 1-2 と同じ。iPhone の **設定 → カメラ → フォーマット → 高効率** にして、店・人・ナンバーの写らない写真を 2 枚撮る。終わったら設定を元に戻してよい。
- **オーナーが要るか**: 要る（iPhone のカメラ）。
- **オーナーの手順**:
  1. 1-2 の 1〜5 と同じ手順で、車種「架空車 タイプ23」、写真は上で撮った **HEIC 2 枚**。
  2. 保存の前に Claude に「1-3 保存します、車種は 架空車 タイプ23」と送り、「計測を始めました」の返事を待ってから保存を押す。
  3. 保存の後、GitHub の repo の `media/` を開き、新しいファイルの**名前の最後（.webp か .heic か）と大きさ**を撮る。
- **期待する結果**: 保存でき、`media/` のファイルは `.webp`、公開の頁に写真が出る。構築が `CONTENT_PHOTO_HEIC` で止まらない。
- **記録**: 時刻・SHA・deployment ID・`media/` のファイル名と大きさ。
- **Claude が後で確かめられること**: `TOOL wait`・`TOOL images`（WebP・向き・EXIF/GPS なし）。原本は 1-10 で。

### 1-4 editor が iPhone の Brave で保存（1 枚と HEIC）【B】

- **証明すること**: Safari 以外のブラウザ（2026-11-28 に admin で通った Brave）でも editor で通る。
- **前提**: 1-2・1-3 と同じ。
- **オーナーが要るか**: 要る。
- **オーナーの手順**:
  1. iPhone の **Brave** で同じ URL を開き、`shop-editor` で入る。
  2. 車種「架空車 タイプ24」・写真 1 枚で保存（前に Claude に一言）。
  3. 車種「架空車 タイプ25」・HEIC 1 枚で保存。
  4. Brave の盾（Shields）の表示が出て止まったら、その画面を撮る。Shields は**変えずに 1 回**、止まった場合だけ変えてもう 1 回。
- **期待する結果**: 2 回とも保存できる。
- **記録**: 1-2 と同じ。Shields を変えたかどうか。
- **Claude が後で確かめられること**: `TOOL wait`・`TOOL images`。

### 1-5 保存から公開までの所要時間（3 回の中央値）【B】

- **証明すること**: 「保存して何分で出るか」を実測で言える（今は未計測）。お客様に約束はしないが、編集者への案内（「数分たっても変わらなければ管理者へ」）の根拠になる。
- **前提**: 1-2・1-3・1-4 の保存のとき、保存の前に Claude に伝えてある。
- **オーナーが要るか**: 保存の合図だけ（別の作業は要らない）。
- **オーナーの手順**: 1-2〜1-4 の「保存の前に Claude に一言、「計測を始めました」の返事を待ってから保存」を守る。
- **期待する結果**: 各回 `"status": "found"` と `elapsed_ms`。3 回以上の中央値。
- **記録**: Claude が JSON の出力を非公開の `~/second-root-trial/evidence/` に `wait-1-2a.json` などの名前で残し、中央値を記録の文書に写す。
- **Claude が後で確かめられること**: これ自体が Claude の読むだけの計測。

### 1-6 利用者の権限（editor・viewer・無効化・パスワードの再設定・削除）【A】

- **証明すること**: お店の人の誰かが辞めた・端末を失くしたときに、管理者が止められる。編集者は管理の画面に入れない。
- **前提**: 1-1〜1-4 が終わっている（`shop-viewer` は削除するので最後に）。
- **オーナーが要るか**: 要る。**利用者の無効化・削除・パスワードの再設定はセキュリティ設定の変更**として、オーナーの承認の上でオーナーが行う（試験用の利用者だけが対象）。
- **オーナーの手順**:
  1. iPhone で `shop-editor` のまま、メニューに **Administration** があるか探す。無ければ「無い」と撮る。
  2. PC で別のブラウザ（または private のウィンドウ）を開き、`shop-viewer` で入る（初回はパスワードを変える）。施工実績を 1 件開き、説明を 1 文字変えて保存を押す。出た表示を撮る。
  3. PC の admin の画面で **Users** → `shop-viewer` → **Disable**。すぐに viewer のウィンドウで何か操作し、出た表示を撮る。viewer でサインインし直してみる。
  4. admin の画面で `shop-editor` → **Reset Password**。新しい仮パスワードをパスワード管理アプリに入れる。iPhone の editor の画面で何か操作し、サインアウトされたかを撮る。新しい仮パスワードで入り、自分のパスワードに変える。
  5. （任意）`backup-admin` で入り、`trial-admin` の Reset Password ができるかを見る（**主の管理者のパスワードの再設定はセキュリティ設定の変更**。承認が出ているときだけ。できたら、すぐに `trial-admin` の新しいパスワードを決め直す）。
  6. admin の画面で `shop-viewer` → **Delete**。一覧から消えたことを撮る。
- **期待する結果**: 1 は出ない／2 は保存できない（読むだけ）／3 はすぐ使えず再サインインもできない／4 は editor が全ての端末でサインアウトされ、新しい仮パスワードで入れる／5 は互いに戻せる／6 は一覧から消える。
- **記録**: 各手順の時刻と画面の文言。GitHub の Commits に viewer の保存が**増えていない**こと。
- **Claude が後で確かめられること**: 2 の後、`TOOL images` で公開の頁が変わっていない（枚数が同じ）。

### 1-7 施工実績の非表示・削除・複数写真（4 枚・5 枚目）【A】

- **証明すること**: お店の人が施工実績を隠す・消すと公開の頁から消える。写真の枚数の上限の動き。
- **前提**: 1-2 で作った「架空車 タイプ21・22」がある。写真が 5 枚以上ある。
- **オーナーが要るか**: 要る（editor で操作）。
- **オーナーの手順**:
  1. editor で「架空車 タイプ21」を開き、表示の切り替え（visible）をオフにして保存（前に Claude に「1-7a 非表示」と一言）。
  2. 「架空車 タイプ22」を**削除**して保存（前に Claude に一言）。
  3. 新しい施工実績「架空車 タイプ26」に写真 **4 枚**で保存。
  4. 同じ施工実績に **5 枚目**を足そうとする。画面が止めるか、保存できるかを撮る。保存できたら、Cloudflare の Deployments でその構築が Success か Failed かを撮る。
- **期待する結果**: 1・2 は公開の頁から消える。3 は 4 枚とも出る。4 は CMS が止めるか、構築が止まって前の公開が残る（どちらでも記録する）。
- **記録**: 時刻・SHA・deployment ID・4 の画面の文言。
- **Claude が後で確かめられること**: `TOOL images` の枚数の増減、`curl -s URL | grep "架空車 タイプ21"` で文字が無いこと（読むだけ）。

### 1-8 構築の失敗で前の公開が残る・復旧【A】

- **証明すること**: お店の人が壊れた内容を保存しても、サイトは前のまま残り、直せば戻る（今は Cloudflare の文書とローカルの試験だけ）。
- **前提**: GitHub の試験用 repo に PC で入れる。試験データの `broken/no-photo.json`（写真が 0 枚の施工実績。`experiments/pages-cms/live-trial-data.mjs` が作る。Claude がその場で中身を渡す。[`cms-live-trial-owner-sheet.md`](cms-live-trial-owner-sheet.md) 付録 A の 11）。
- **オーナーが要るか**: 要る（試験用 repo への commit はオーナーの口座）。
- **オーナーの手順**:
  1. Claude に「1-8 始めます」と送る。Claude が今の公開の頁の画像の数を記録する。
  2. GitHub の試験用 repo → `content/works/` → **Add file → Create new file**。名前 `broken-test.json`、中身は Claude が渡した文をそのまま貼る。**Commit directly to the main branch** で commit。
  3. Cloudflare の Deployments で新しい構築が **Failed** になるのを待つ。失敗した構築を開き、記録の**最後の 10 行**を撮る（日本語の理由が出るはず）。
  4. Claude に「失敗しました」と送る。Claude が公開の頁が前のままかを確かめる。
  5. GitHub で `content/works/broken-test.json` を開き、ゴミ箱の印（**Delete file**）→ commit。
  6. 次の構築が **Success** になるのを撮る。
- **期待する結果**: 3 で構築が失敗し `CONTENT_INVALID` などの日本語の理由。4 で公開の頁は変わらない。6 で成功し、頁は 2 の前と同じ。
- **記録**: 2 と 5 の SHA、失敗と成功の deployment ID、記録の最後の行の写真。
- **Claude が後で確かめられること**: `TOOL images` の結果が 1 と 4 と 6 で同じ（枚数・ファイル名）。`curl -sI URL` が 200。

### 1-9 Cloudflare の Rollback と、最新に戻す【A】

- **証明すること**: 間違った内容を出したとき、repo を触らずに、すぐ前の公開に戻せる。次の保存で最新に戻ることも確かめる（[`cms-incident-recovery.md`](cms-incident-recovery.md) §2）。
- **前提**: 成功した deployment が 2 つ以上ある（1-2 以降で増えている）。
- **オーナーが要るか**: 要る（Cloudflare の口座）。試験用プロジェクトだけ。
- **オーナーの手順**:
  1. Cloudflare → Workers & Pages → `sr-cms-trial-autocare` → **Deployments** → **All deployments**。
  2. いちばん新しい Success の 1 つ前の行の「**⋯**」→ **Rollback to this deployment** → 確認。Claude に「Rollback しました」と送る。
  3. Claude の確認の後、いちばん新しい Success の行の「⋯」→ **Rollback to this deployment** で最新に戻す。Claude に送る。
- **期待する結果**: 2 の直後は前の頁（最新の施工実績が無い）、3 の後は最新に戻る。
- **記録**: 時刻、戻した先と戻した後の deployment ID、画面の写真。
- **Claude が後で確かめられること**: 2 と 3 の後に `TOOL images` と `curl -s URL | grep "<最新の車種>"`。

### 1-10 GitHub に保存された写真（原本）の独立の検証【B】

- **証明すること**: GitHub に保存される時点で、写真が WebP になり位置情報が消えている（今は ChatGPT 側の解析とオーナーの報告だけ。Claude の独立の確認が無い）。
- **前提**: 1-2〜1-4 が終わっている。
- **オーナーが要るか**: 要る（repo は非公開で、Claude の token では読めない）。
- **オーナーの手順**:
  1. GitHub の試験用 repo の最初の頁 → 緑の **Code** → **Download ZIP**。ブラウザの「ダウンロード」フォルダに `sr-cms-trial-autocare-main.zip` ができる。
  2. 自分の WSL の端末（Ubuntu、自分の WSL の利用者）で、次の 1 行を貼って Enter（`<Windowsの利用者名>` は自分の名前に直す。sudo のパスワードを聞かれたら入れる）:

     ```bash
     sudo install -o sr-designgen -g sr-designgen -m 0600 /mnt/c/Users/<Windowsの利用者名>/Downloads/sr-cms-trial-autocare-main.zip /home/sr-designgen/second-root-trial/repo-zip-session1.zip
     ```

  3. Claude に「repo-zip-session1.zip を置きました」と送る。
  4. Claude の確認が終わったら、Windows の「ダウンロード」の `sr-cms-trial-autocare-main.zip` を削除する（ごみ箱も空にする）。
- **期待する結果**: `originals` の出力で `with_gps` が空、`media/` の新しい写真が全て WebP。
- **記録**: Claude が ZIP の sha256 と出力の JSON を非公開の `evidence/` に残し、結果だけを記録の文書に写す。
- **Claude が後で確かめられること**: ZIP を新しい空のフォルダに展開し、`TOOL originals --repo <そのフォルダ>`（読むだけ）。

### 1-11 Additions の Domains を 1 行に・GitHub でのサインインを無効のまま【A】

- **証明すること**: 納品の標準 §4.7 の設定が実際に残る（今は記録に結果の行が無い）。
- **前提**: admin で入れる。
- **オーナーが要るか**: 要る。**セキュリティ設定の変更**なので、オーナーの承認の上でオーナーが行う。
- **オーナーの手順**:
  1. PC で admin で入る → **Administration** → **Domains**。一覧を撮る。
  2. `sr-cms-trial-autocare.pages.dev` の **1 行だけ**になっているか見る。`localhost` や `*` の付いた行があれば消して保存する。
  3. **Sign-in methods** を開き、「Allow signing in with GitHub」が**無効**であることを撮る（変えない）。
  4. 一度サインアウトし、admin で入り直せることを確かめる。iPhone の editor でも入れることを確かめる。
- **期待する結果**: Domains が 1 行、GitHub のサインインは無効、どちらの端末でも入れる。
- **記録**: 変更の前と後の写真、時刻。
- **Claude が後で確かめられること**: なし（管理の画面の中）。

### 1-12（任意）Pages CMS との両立【C】

- 実案件 A は Sveltia CMS + Additions を使う見込みで、hosted の Pages CMS は写真の 413 のため第一候補ではない。**既定では行わない**。行うなら現状 §3.1 の行のとおり（Sveltia で保存した施工実績を app.pagescms.org で開き、文章だけ直して保存）。

### 1-13 セッションの終わりの後片付け（決めること）

- `backup-admin` と `shop-editor` を**残すか・無効にするか・削除するか**をオーナーが決める（`shop-viewer` は 1-6 で削除済み）。セッション 2 の 2-7 で `shop-editor` を使うので、既定は**セッション 2 まで残し、2-12 で決める**。
- 無効化・削除はセキュリティ設定の変更（試験用の利用者だけ）。決めた内容と時刻を記録に書く。仮パスワードの控えはパスワード管理アプリの中で整理する。

## 4. セッション 2: 統合 ZIP の適用と公開の検査

**前提の承認: 「CMS統合ZIPの実環境適用」（個別承認）**。セッション 1 が終わった後。秘密は扱わない。

### 2-1 ZIP の照合【A】

- **証明すること**: 当てる ZIP が、Second Root が手元で試験したものと同じ。
- **前提**: ZIP は Claude の側の非公開の置き場（`/home/sr-designgen/second-root-trial/update-integrated-2026-11-29/`）にある。Windows 側の受け取りのフォルダは、OneDrive などで**同期されない**場所にする（例 `C:\sr-trial\`。「ドキュメント」「デスクトップ」は同期されることがあるので使わない）。
- **オーナーが要るか**: 要る（PC の手元のファイル）。
- **オーナーの手順**:
  0. エクスプローラーで `C:\sr-trial\` を作り、フォルダを右クリックして OneDrive などの同期の印（雲の印）が付いていないことを確かめる。自分の WSL の端末（自分の WSL の利用者）で、次の 2 行を 1 行ずつ貼って Enter:

     ```bash
     sudo cp /home/sr-designgen/second-root-trial/update-integrated-2026-11-29/integrated-update.zip /mnt/c/sr-trial/integrated-update.zip
     ```

     ```bash
     sudo cp /home/sr-designgen/second-root-trial/update-integrated-2026-11-29/manifest.json /mnt/c/sr-trial/manifest.json
     ```

  1. Windows で `C:\sr-trial\` を開き、アドレス欄に `powershell` と打って Enter。
  2. `Get-FileHash .\integrated-update.zip` と打つ。出た長い文字が `F85E9D3A4EB819968558A32FB0057AE098D89F7D192D84BB2B025F013B13CAA5` と同じか見る（大文字・小文字の違いは気にしない）。
  3. 違えば**止まる**。
- **期待する結果**: 一致。
- **記録**: 一致したかどうか、時刻。
- **Claude が後で確かめられること**: 手元の写しの `sha256sum`（2026-11-30 に一致を確認済み）。

### 2-2 20 ファイルを 1 つの commit で上げる【A】

- **証明すること**: 設定と `site/` を一緒に上げれば、構築が通り、CMS で保存した施工実績と写真は残る。
- **前提**: 2-1 が一致。ZIP を展開したフォルダ。
- **オーナーが要るか**: 要る（試験用 repo への commit）。
- **オーナーの手順**:
  1. ZIP を展開する。中に `.pages.yml`・`README.md`・`admin`・`build.mjs`・`lastmod.mjs`・`site.config.json`・`site`・`tests` がある。
  2. Windows で `.pages.yml` が見えないときは、エクスプローラーの「表示」→「隠しファイル」にチェック。
  3. GitHub の試験用 repo → **Add file → Upload files**。展開した中身を**全部まとめて**ドラッグする（フォルダの中の位置が保たれる）。
  4. 一覧が 20 ファイルか数える（`manifest.json` の一覧と同じ。`content/` と `media/` は無い）。
  5. Commit message に `Integrated update (SEO, inquiry, CSP via _headers; indexing off)` と入れ、**Commit directly to the main branch** で commit。
  6. Cloudflare の Deployments で構築が **Success** になるのを待つ。構築の記録の最後に `build ok` があるかを撮る。Claude に SHA と deployment ID を送る。
  7. Failed なら、記録の最後の 10 行を撮って Claude に送り、**続けない**（前の公開は残っている）。**注意: repo は ZIP の版のまま壊れた状態なので、この後の CMS の保存もすべて構築が失敗する**（保存は GitHub に入るが公開されない）。直すには repo を ZIP の前の版に戻す必要があり、それは 2-10 の**別の承認**が要る。承認が出るまで CMS で保存しない。
  8. 構築が Success になったら、Windows の `C:\sr-trial\` の ZIP と展開したフォルダを削除する（ごみ箱も空にする）。
- **期待する結果**: Success、`build ok`。CMS で保存した施工実績（2026-11-28 に管理者で保存した 79c1a7d9 と写真 3 枚、およびセッション 1 で足した施工実績）が頁に残る。
- **記録**: SHA・deployment ID・構築の記録の写真。
- **Claude が後で確かめられること**: `TOOL images --url URL` で、セッション 1 の写真が残っている（枚数・ファイル名）。

### 2-3 施工実績ごとの頁と 404【A】

- **証明すること**: 表示中の施工実績だけに `/works/<ID>/` の頁ができ、消した・隠した施工実績の URL は 404。
- **前提**: 2-2 が Success。
- **オーナーが要るか**: 要らない（Claude が公開 URL を読む）。オーナーは iPhone で 1 頁開いて見た目を見るだけ。
- **オーナーの手順**: 1. iPhone で公開のサイトを開き、一覧の「この施工を詳しく見る」を 1 つ押す。2. 頁が開き、写真と文が出るかを撮る。
- **期待する結果**: 表示中の実績の頁は 200。1-7 で隠した・消した実績の `/works/<ID>/` は 404 と「ページが見つかりません」。
- **記録**: Claude が URL ごとの状態の番号を記録に写す。
- **Claude が後で確かめられること**: `curl -sI URL/works/<ID>/`（表示中・非表示・削除の各 1 つ）、`curl -sI URL/no-such-page/` が 404。

### 2-4 `_headers` の CSP と noindex【A】

- **証明すること**: Cloudflare Pages が `_headers` を実際に付ける。店の頁と写真に厳しい CSP、`/admin/` には店の CSP が重ならない。全てに noindex（現状 §2 の「ヘッダの実物」(c)）。
- **前提**: 2-2 が Success。
- **オーナーが要るか**: 要らない。
- **オーナーの手順**: なし（Claude に「2-2 終わりました」と送るだけ）。
- **期待する結果**:
  - トップ・`/works/<ID>/`・`/media/<写真>`: `content-security-policy: default-src 'none'; script-src 'none'; style-src 'self'; img-src 'self'; connect-src 'none'; … frame-ancestors 'none'`（`unsafe-inline` なし）と `x-robots-tag: noindex, nofollow`。
  - `/admin/`: CSP のヘッダは `frame-ancestors 'none'` だけ（管理画面の本体の CSP は HTML の meta）。店の CSP が**重ならない**（同じヘッダが 2 つ、またはカンマでつながっていない。`_headers` は複数の規則が当たるとカンマでつなぐため [C3]）。noindex は付く。
- **記録**: Claude が `curl -sI` の出力（ヘッダの名前と値だけ）を非公開の `evidence/headers-<deployment>.txt` に残し、合否を記録に写す。
- **Claude が後で確かめられること**: `curl -sI URL/`、`curl -sI URL/works/<ID>/`、`curl -sI URL/admin/`、`curl -sI URL/media/<写真>`、`curl -sI URL/robots.txt`。

### 2-5 ブラウザで CSP の違反が無い・デザインが崩れない【A】

- **証明すること**: CSP を付けても頁が正しく出る（手元の 13 頁の確認の実環境版）。
- **前提**: 2-2 が Success。PC の Chrome か Edge。
- **オーナーが要るか**: 要る（目で見る判断）。Claude は公開の頁を自分の手元のブラウザで開いて違反を数えることもできる（読むだけ）。
- **オーナーの手順**:
  1. PC の Chrome で公開のサイトを開き、キーボードの **F12** → 上の **Console** を押す。
  2. 赤い行に `Content Security Policy` の文字があるかを見る。トップ・施工実績の一覧・詳しい頁 2 つで同じことをする。
  3. iPhone の Safari でも同じ頁を開き、写真が出ない・文字が崩れているところが無いかを見る（iPhone では Console は見ない）。
- **期待する結果**: CSP の違反 0 件、崩れなし。
- **記録**: 頁ごとに「違反 0／崩れなし」、違反があれば赤い行の写真。
- **Claude が後で確かめられること**: 手元の Chromium で同じ頁を開いて違反を数える（読むだけの GET）。Chromium を動かす前に実機の resource preflight（`scripts/ops/wsl-resource-preflight.sh`、[`wsl-resource-preflight.md`](../operations/wsl-resource-preflight.md)）を行う。

### 2-6 検索に出ない設定（robots・sitemap）【A】

- **証明すること**: `seo.indexing: "off"` のとき、robots.txt は止めず（`Allow: /`）、sitemap は作られない。
- **前提・オーナー**: 要らない。
- **期待する結果**: `robots.txt` に `Allow: /`、`Sitemap:` の行なし。`/sitemap.xml` は 404。
- **記録・Claude の確認**: `curl -s URL/robots.txt`、`curl -sI URL/sitemap.xml`。

### 2-7 ZIP の後も管理画面で保存できる（editor の iPhone、写真と HEIC）【A】

- **証明すること**: 実案件 A が使う構成（ZIP の後）で、管理画面の CSP（`'wasm-unsafe-eval'`・Worker の `https://`・`wss://`・`form-action https://github.com`）が残り、保存が通る。
- **前提**: 2-2 が Success。`shop-editor` で入れる。
- **オーナーが要るか**: 要る。
- **オーナーの手順**: 1-2 の 1〜5 を、車種「架空車 タイプ31」・写真 1 枚で、次に「架空車 タイプ32」・HEIC 1 枚で。保存の前に Claude に一言、「計測を始めました」の返事を待ってから保存。
- **期待する結果**: 2 回とも保存・公開される。新しい頁 `/works/<ID>/` もできる。
- **記録**: 1-2 と同じ。
- **Claude が後で確かめられること**: `TOOL wait`・`TOOL images`、新しい `/works/<ID>/` の `curl -sI`。

### 2-8 CMS の新しい欄（住所の表示・メール・LINE の ID）【A】

- **証明すること**: お客様が問い合わせの情報を自分で入れられる欄が出て、保存しても構築が通る。架空の店では問い合わせのボタンは出ない（設計どおり）。
- **前提**: 2-2 が Success。admin で入れる。
- **オーナーが要るか**: 要る。
- **オーナーの手順**:
  1. admin で入り、「営業時間・臨時休業」を開く。
  2. 「住所をサイトに表示する」「問い合わせのメールアドレス」「LINE 公式アカウントの ID」の 3 つの欄があるかを撮る。
  3. メールの欄に `test@example.com`、LINE の欄に `@example_test` を入れて保存する（実在の店・人のものは入れない）。
  4. 構築が Success かを撮る。
- **期待する結果**: 欄が出る。保存・構築が通る。公開の頁にメール・LINE のボタンは**出ない**（架空の店）。
- **記録**: 欄の写真・SHA・deployment ID。
- **Claude が後で確かめられること**: `curl -s URL | grep -c "line.me"` が 0（読むだけ）。

### 2-9（任意）公開前の自動の点検が実環境の構築で止める【B】

- **証明すること**: `seo-check.ts` が Cloudflare の構築でも動き、問題があれば日本語で止める（今はローカルだけ）。
- **オーナーの手順**: editor で 2 つの施工実績の説明をまったく同じ文にして保存 → 構築が Failed か、記録に `SEO_CHECK_FAILED` などが出るかを撮る → 片方を直して保存 → Success。
- **期待する結果**: 説明の重複が見つかる（現状 §2: 重複は頁を出したまま noindex のこともある。止まるか注意かを記録する）。
- **Claude の確認**: 構築の前後で `TOOL images` が同じ。

### 2-10（任意）ZIP の戻し方

- 戻すときは Cloudflare の Deployments で ZIP の**前**の deployment に **Rollback to this deployment**（1-9 と同じ操作）。repo は ZIP のままなので、次の保存で ZIP の版に戻る。repo も戻すなら、別の承認で ZIP の前の版のファイルを上げる（手順は [`cms-additions-trial-steps.md`](cms-additions-trial-steps.md) §9 と同じ形）。**既定では行わない**（1-9 で Rollback そのものを確かめるため）。ただし 2-2 で構築が失敗したときは、repo を ZIP の前の版に戻すこと自体が**別の承認（ZIP の取り消しの実環境への適用）**の対象になる。

### 2-11（既定では行わない）`*.pages.dev` から独自ドメインへの 301

- **証明すること**: 独自ドメインに移したとき、古い `*.pages.dev` の URL を 301 で正規のホストへ送れる（現状 §2・§4.3 で「方法も未確認」）。
- **2026-11-30 に公式の文書で分かったこと**:
  - `_redirects` は**ドメイン単位の転送をしない**（Cloudflare Pages の Redirects の頁の表で「Domain-level redirects」が非対応 [C5]）。
  - 公式の方法は **Bulk Redirects**: Pages のプロジェクトに独自ドメインがあることを確かめ → Bulk Redirects の一覧を作り、元 `<project>.pages.dev`、先 `https://<独自ドメイン>`、状態 `301`、「preserve query string」「subpath matching」「preserve path suffix」「include subdomains」を有効 → その一覧を使う規則を作る → `<project>.pages.dev` を開いて確かめる [C4]。
  - Bulk Redirects は**アカウント単位**の設定で、Free でも規則 15・一覧 5・転送 10,000 件まで [C6]・[C7]。
- **試験用サイトで行わない理由**: 試験は `*.pages.dev` だけで独自ドメインが無い。行うにはオーナーの既存のドメインに試験用のサブドメインを足し、アカウント単位の Bulk Redirects を作る必要があり、**オーナーの既存の 4 つのプロジェクト・DNS と同じアカウントの設定を変える**（記録の環境の行で「変えていない」と約束した範囲）。
- **要る承認**: セキュリティ設定の変更（アカウント単位の Bulk Redirects・DNS）。**既定は、実案件 A が独自ドメインを使うと決まったときに、お客様のアカウントで、お客様の承認の上で行う**（そのときの手順は上の公式の手順）。
- **Claude が後で確かめられること**: `curl -sI https://<project>.pages.dev/works/<ID>/?a=1` が `301` と `location: https://<独自ドメイン>/works/<ID>/?a=1`。

### 2-12 セッション 2 の終わりの後片付け（決めること）

- 1-13 で残した `backup-admin` と `shop-editor` を、**残すか・無効にするか・削除するか**をオーナーが決める（2-7 で `shop-editor` を使い終わったので、ここで決める）。セッション 3 は Additions の利用者を使わない。
- 無効化・削除はセキュリティ設定の変更（試験用の利用者だけ）。決めた内容と時刻を記録に書き、パスワード管理アプリの控えを整理する。残すなら、試験用サイトの次の試験まで使わない旨を記録に書く。
- `C:\sr-trial\` に ZIP・展開したフォルダが残っていないことを確かめる。

## 5. セッション 3: LINE 公式アカウント（試験用アカウントだけ）

**前提の承認**: 外部アカウントの新規作成（オーナー名義の試験用のビジネス ID・ビジネスマネージャーの組織・LINE 公式アカウント、必要なら 3-5 の作業用 LINE）、セキュリティ設定の変更（権限管理のメンバーの招待と削除）。**お客様のアカウントは作らない・触らない**。3-6 はセッション 2 の後。手順と出典は [LINE 標準](line-official-account-standard.md)（以下 §番号はその文書）。

方針:
- 試験用アカウントの名前は「**Second Root 試験用**」など、**実在の Second Root の試験であることが分かる名前**にする。架空の店「そらいろ」の名前を名乗らない（実在しない店として LINE に登録することは避ける。規約・ガイドラインの照合は【未確認】）。
- **認証済アカウントの申請はしない**（架空の内容で審査に出さない。審査は実案件 A のお客様が自分で行う、§2）。
- 一斉の配信は送らない。無料のコミュニケーションプランのまま（有料の操作をしない）。

### 3-1 開設（ビジネス ID と未認証アカウント）【A】

- **証明すること**: お客様に案内する開設の流れ（ビジネス ID → ビジネスマネージャーの組織 → アカウント）が、今の画面でもそのとおりか。必須の入力項目（§1 で【未確認】）を埋める。
- **前提**: オーナーの試験用のメールアドレス（お店の共用のメールの代わり）、SMS を受けられる電話。
- **オーナーが要るか**: 要る（オーナー名義の登録・SMS の認証）。
- **オーナーの手順**:
  1. PC で `https://entry.line.biz/start/jp/` を開く。
  2. 「メールアドレスで登録」を選び、試験用のメールアドレスを入れる。届いたメールのリンクを開き、名前とパスワード（パスワード管理アプリで作る）を入れ、SMS のコードを入れる。
  3. ビジネスマネージャーの組織を作るよう求められたら、「Second Root 試験用」の名前で作る。
  4. LINE 公式アカウントの作成の画面で、アカウント名「Second Root 試験用」、業種は近いもの、メールは試験用のもの。**入力を求められた欄の名前を全部メモする**（値はメモしない）。
  5. 作れたら管理画面（`https://manager.line.biz/`）に入れることを確かめる。
- **期待する結果**: 未認証（灰色のバッジ）のアカウントができる。
- **記録**: 時刻、求められた欄の名前の一覧、本人確認の書類を求められたか、ビジネスマネージャーの組織が必須だったか。**パスワード・SMS のコード・ID は書かない**（LINE の ID だけは 3-3 で使うので非公開の記録には書いてよい）。
- **Claude が後で確かめられること**: なし（Claude はサインインしない）。記録の欄の名前を LINE 標準 §1 の【未確認】の行に写す。

### 3-2 初期設定（あいさつ・応答・写真の受け取り）【A】

- **証明すること**: お客様と一緒に行う初期設定（§4）の場所と名前が今の画面と同じか。営業時間・応答時間の設定の場所（【未確認】）を埋める。
- **前提**: 3-1。
- **オーナーが要るか**: 要る。
- **オーナーの手順**:
  1. 管理画面の **設定 → 応答設定**: 「チャット」を**オン**、あいさつメッセージを**オン**。
  2. **トークルーム管理 → あいさつメッセージ** に、LINE 標準 §4 の文例を貼って保存。
  3. **設定 → アカウント設定**: 写真・動画の受け取りを**オン**、グループへの参加を**オフ**。
  4. 営業時間（応答時間）を決める場所を探し、メニューの名前を撮る。
- **期待する結果**: どれも設定でき、メニューの名前が LINE 標準と同じ（違えばその名前を記録）。
- **記録**: 各画面の写真（個人の情報が写らないもの）とメニューの名前。
- **Claude が後で確かめられること**: なし。違いを LINE 標準に写す PR。

### 3-3 友だち追加の URL と QR【A】

- **証明すること**: サイトに置く `https://line.me/R/ti/p/%40{ID}` の形で、iPhone からアカウントが開く（実環境で【未試験】、§5.1）。管理画面が出す URL の形（`lin.ee` など、【未確認】）を記録する。QR を画像で保存できる。
- **前提**: 3-1。オーナーの個人の LINE が入った iPhone。
- **オーナーが要るか**: 要る。
- **オーナーの手順**:
  1. 管理画面の **ホーム → 友だち追加ガイド** を開く。URL の「コピー」を押し、その URL を非公開のメモに貼る（**チャットには貼らない**。形だけを Claude に伝える: 「line.me/R/ti/p/ で始まる」「lin.ee で始まる」など）。
  2. 同じ画面で **QR コードを保存**。保存されたファイルの名前の最後（.png など）と大きさ（縦×横）を記録する。
  3. Claude が、管理画面に出ている LINE の ID（`@` から始まる）から `https://line.me/R/ti/p/%40…` の形の URL の作り方を説明するので、オーナーが自分で作り、iPhone のメモに貼って押す。
  4. 試験用アカウントのプロフィールが LINE のアプリで開くかを撮る。
- **期待する結果**: 3 の URL でアカウントが開く。QR は画像のファイルで保存できる。
- **記録**: 管理画面が出した URL の形、3 で開いたか、QR のファイルの形式と大きさ。
- **Claude が後で確かめられること**: なし（LINE のアプリの中）。手元で `inquiry.ts` の `lineHref` が同じ形を作ることはローカルの試験で確かめ済み。

### 3-4 チャットの返信はメッセージの数に入らない【B】

- **証明すること**: お客様の客からの相談にチャットで返すだけなら、無料のプラン（月 200 通）を減らさない（§3、公式の文書だけ）。
- **前提**: 3-2・3-3。オーナーの個人の LINE で試験用アカウントを友だちに追加してある。
- **オーナーが要るか**: 要る。
- **オーナーの手順**:
  1. 管理画面で今月のメッセージの使用数（ホームか分析の画面）を撮る。
  2. 個人の LINE から試験用アカウントに「試験です」と送る。あいさつメッセージと応答メッセージが届くかを撮る。
  3. 管理画面の **チャット** で「試験の返信です」と返す。
  4. もう一度、メッセージの使用数を撮る。
- **期待する結果**: 1 と 4 の数が同じ。
- **記録**: 2 枚の写真と時刻。
- **Claude が後で確かめられること**: なし。

### 3-5 権限: 運用担当者として招き、外す【A】

- **証明すること**: 「Second Root を一時的に入れ、引き渡しで外す」手順（§6）がそのまま通る。権限の種類の全体と、運用担当者ができないこと（【未確認】）を埋める。
- **前提**: 3-1。招かれる側の LINE（Second Root の作業用、ログインにメールアドレスを設定済み）が**すでにある**こと。オーナーが両方を持つ。まだ無いなら、その LINE の作成も**外部アカウントの新規作成の承認**の対象で、承認が出るまで 3-5 は行わない。
- **オーナーが要るか**: 要る。**権限の変更はセキュリティ設定の変更**として、オーナーの承認の上でオーナーが行う。
- **オーナーの手順**:
  1. 管理画面の **設定 → 権限管理 → メンバーの追加**。「権限の種類」の選択肢を**全部**撮る。
  2. **運用担当者** を選んで **URL を発行**。URL は 24 時間で切れ、1 人だけ使える。URL はチャットに貼らない。
  3. 作業用の LINE でその URL を開き、参加する。
  4. 作業用の LINE で管理画面に入り、**設定 → アカウント設定**の「アカウント認証をリクエスト」が押せないこと、権限管理が開けないことを撮る。
  5. オーナーの管理者の画面に戻り、メンバーの一覧から作業用の LINE を**削除**。一覧に残っていないことを撮る。
  6. （見るだけ）自分（最後の管理者）を削除するボタンがあるか・押せない表示かを撮る。**押さない**。
- **期待する結果**: 招待・参加・削除がそのとおり。運用担当者は認証の申請と権限管理ができない。
- **記録**: 権限の種類の一覧、4 と 5 と 6 の写真、時刻。
- **Claude が後で確かめられること**: なし。LINE 標準 §6・§10 の未確認の 2 に写す。

### 3-6 CMS の LINE の欄に試験用の ID を入れる（セッション 2 の後）【B】

- **証明すること**: 本物の形の LINE の ID（試験用アカウントのもの）が、CMS の入力の検査（`@` から始まる形）と構築を通る。架空の店ではボタンは出ない。
- **前提**: セッション 2 の 2-8 が終わっている。3-1 の LINE の ID。
- **オーナーが要るか**: 要る。
- **オーナーの手順**: admin で「営業時間・臨時休業」の LINE の欄を 2-8 の `@example_test` から試験用アカウントの ID に替えて保存。構築が Success かを撮る。
- **期待する結果**: 保存・構築が通る。公開の頁に LINE のボタンは出ない（架空の店）。ボタンの見た目とリンクの形は、Claude が手元で「架空でない」設定の試験の構築で確かめる（ローカル (b)。構築や Chromium での確認の前に実機の resource preflight を行う）。
- **記録**: SHA・deployment ID。
- **Claude が後で確かめられること**: `curl -s URL | grep -c "line.me"` が 0。

### 3-7 後片付け（試験用 LINE アカウント）

- **既定: 残しておく**（使わずに置く）。削除は元に戻せず、30 日後に全て消える（§7）。1 年以上アクセスが無いと LY が契約を終えられる（§7）ので、残すならたまに入る。
- 削除するかはオーナーが決める（削除は**データの削除**として別に決める）。

## 6. 実環境では試さないもの（この文書の範囲の外）

| 項目 | 理由 | いつ・どこで |
|---|---|---|
| Google ビジネスプロフィール | 架空の店では作れない（実在の店だけ）。お客様の名義 | 実案件 A で、お客様が作る（[`delivery-services-status.md`](delivery-services-status.md) §4.1） |
| Search Console | 架空の店を検索に出さない。確認済みの所有者はお客様 | 実案件 A で、`seo.indexing: "on"` の前 |
| 独自ドメインの購入・DNS・301 | お客様の名義。2-11 | 実案件 A の契約の後 |
| Cloudflare Web Analytics | 架空の店は構築が拒否する（同意 `consent: true` が要る） | 実案件 A でお客様の同意の後 |
| 問い合わせフォーム（段階 2） | 研究中（Email Sending は Beta） | 別の承認と試験 |
| お客様の口座での納品の手順全体（[`cms-delivery-standard.md`](cms-delivery-standard.md) §2〜§4） | お客様のアカウントの作成・変更は承認されていない | 実案件 A の契約の後、お客様と一緒に |

## 7. 結果を何に使うか

- 各試験の結果で、[`delivery-services-status.md`](delivery-services-status.md) の (c) を (a) に、[`cms-delivery-standard.md`](cms-delivery-standard.md) の【未試験】を【試験済】に、[`cms-meeting-brief-2026-11-30.md`](cms-meeting-brief-2026-11-30.md) の C を A に直す（Claude の PR）。
- 1-2・1-3・2-7 が通れば、実案件 A のお店の人に「iPhone の普段のブラウザで、写真つきの施工実績を出せます（編集者の権限で確かめました）」と言える。1-8・1-9 が通れば「失敗しても前のサイトが残り、すぐ前の公開に戻せます」と言える。
- 3-1〜3-5 の結果で LINE 標準の【未確認】（開設の欄・権限の種類・URL の形）を埋め、実案件 A の開設の日の手順書にする。
- 失敗した試験は、直す PR か、標準から外す判断（オーナー）に回す。

## 8. 出典（2026-11-30 に読んだ公式の頁）

| 記号 | URL | 使った点 |
|---|---|---|
| C3 | https://developers.cloudflare.com/pages/configuration/headers/ | `_headers` は複数の規則が当たると同じヘッダをカンマでつなぐ（[`delivery-services-status.md`](delivery-services-status.md) §6 の C3） |
| C4 | https://developers.cloudflare.com/pages/how-to/redirect-to-custom-domain/ | `*.pages.dev` から独自ドメインへの転送は Bulk Redirects（一覧と規則、301、4 つの選択肢） |
| C5 | https://developers.cloudflare.com/pages/configuration/redirects/ | `_redirects` は「Domain-level redirects」に非対応 |
| C6 | https://developers.cloudflare.com/rules/url-forwarding/bulk-redirects/ | Bulk Redirects はアカウント単位 |
| C7 | https://developers.cloudflare.com/rules/url-forwarding/ | Free: Bulk Redirect の規則 15・一覧 5・転送 10,000 件（アカウントごと） |
| LINE | [`line-official-account-standard.md`](line-official-account-standard.md) §10 | LINE の手順・料金・権限の出典（同文書で 2026-11-30 に参照） |
