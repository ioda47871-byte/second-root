# キーワードの調べ方と、問い合わせの導線・フォームの標準

- 位置づけ: Issue #380（DEV-380）の関連。`docs/design/seo-standard.md`（SEO の標準）の §2（キーワード）と §9（問い合わせの導線）を、**手順・記入用の表・判断の規則**まで具体にしたもの。競合の調べ方は `docs/design/seo-competitor-research.md`。
- owner の方針（2026-11-29）: SEO のためにデザインの質を下げない／質の低い頁を量産しない／**お客様が自分で回せる道具**を渡す／一括の料金に継続の SEO 作業は含めない。
- 調べ方: 公式の公開頁を読むだけ。サインイン・アカウント作成・送信は一切していない。**参照日はすべて 2026-11-29**。引用は原文のまま。公式に書かれていないことは **未確認**、推定は **推定** と書く。
- 実在の顧客の名前・地域は出さない。例は「架空の車の手入れ店（地方の市、来店型）」で書く。

## 0. 要点

| 領域 | 標準 |
|---|---|
| キーワード | 「業種 × 地域 × 実際の作業」で、お客様への聞き取り → Google の検索候補・関連する検索（手で見る）→ Google トレンド（相対値）→ 公開後は Search Console のクエリ。キーワード プランナーは広告アカウントが要るので標準外 |
| 頁の割り当て | **1 頁に主な意図を 1 つ**。地域名だけ替えた頁は作らない。お客様の実際の作業だけ |
| 電話 | `<a href="tel:+81…">` 国番号つき・記号なし。表示はお客様の表記。全頁から 1 回で届く場所に |
| LINE | 公式の形 `https://line.me/R/ti/p/%40{LINE ID}` の**ただのリンク**。LINE のスクリプトは埋め込まない |
| 置き場所 | ヘッダ（または最初の画面）・各頁の終わり・施工実績の頁の終わり・フッタ。SP の固定の帯は**任意**で、デザインの判断を優先 |
| 押しやすさ | 主要な導線は 44×44 CSS px 以上（WCAG 2.5.5 AAA）、最低でも 24×24（2.5.8 AA） |
| クリックの計測 | Cloudflare Web Analytics は**クリック（カスタムイベント）を数えられない**。使う場合も、通信先・CSP・プライバシーを確かめ**お客様の同意の後**に有効にし、問い合わせ頁・送信完了頁の閲覧数で数える。電話はお客様の記録 |
| フォーム | 候補の標準: **お客様名義の Cloudflare で Pages Functions + Turnstile + Email Service（`send_email`、確認済みの宛先へ）**。Email Sending は Beta のため、導入は個別承認と試験の後。それまでは mailto + 電話 + LINE |

---

## 1. キーワードの調べ方（業種 × 地域 × 作業）

### 1.1 規則（MUST）

1. **お客様が実際に提供している作業・実際に客が来る地域・お客様の客が実際に使う言葉**だけを候補にする。
2. **1 頁 = 主な検索の意図 1 つ**。例: 「コーティングの頁」と「PPF の頁」は分けるが、「○○市 コーティング」「△△市 コーティング」の頁は作らない。
3. **地域名・車種名・作業名を差し替えただけの頁を作らない**。Google のスパムポリシーは doorway abuse の例として次を挙げる（https://developers.google.com/search/docs/essentials/spam-policies 、参照 2026-11-29）:
   - "Doorway abuse is when sites or pages are created to rank for specific, similar search queries."
   - "Having multiple domain names or pages targeted at specific regions or cities that funnel users to one page"
   - "Creating substantially similar pages that are closer to search results than a clearly defined, browseable hierarchy"
   - キーワードの詰め込みの例として "Blocks of text that list cities and regions that a web page is trying to rank for"
4. 調べた語は**見出し・title・説明文の言い方を選ぶため**に使う。語の数だけ頁を増やさない。
5. 自動の取得（検索結果のスクレイピング）はしない。人が画面で見て記録する。
6. 調査は案件の着手時に 1 回（目安 1〜2 時間）と、公開 2〜3 か月後の Search Console の見直し 1 回（お客様が自分でできる手順書を渡す）。**継続の調査は一括の料金に含めない**。

### 1.2 道具と、公式に書かれていること

| 道具 | 費用・前提 | 使い方 | 公式（参照 2026-11-29） |
|---|---|---|---|
| お客様への聞き取り | 無料 | 「お客様の客が電話・LINE・来店で何と言うか」を 10〜30 語。最も確かな一次情報 | — |
| Google の検索候補（オートコンプリート） | 無料・サインイン不要 | 「作業名」「作業名＋地域名」「作業名＋料金」などを入れて候補を記録 | https://support.google.com/websearch/answer/7368877 : "autocomplete predictions reflect real searches that have been done on Google." / 考慮するもの "The language of the query / The location a query is coming from / Trending interest in a query / Your past searches" / "It doesn't simply display the most common queries on a given topic. That's why it differs from and shouldn't be compared against Google Trends." |
| 関連する検索 | 無料 | 検索結果の下の「関連する検索」を記録 | https://support.google.com/websearch/answer/106230 : "If you're not signed in to your Google Account, Google shows you searches that are like your recent ones." → **関連する検索の作られ方の公式の説明は見つからなかった（未確認）**。自分の検索履歴の影響を受けうる |
| Google トレンド | 無料 | 言い方の比較（例: 「ガラスコーティング」と「セラミックコーティング」）、季節の山、地域の比較 | https://support.google.com/trends/answer/4359550 : "Compare up to 8 groups of terms at once and up to 50 terms in each group." / "You won't get results for misspellings, spelling variations, synonyms, plural, or singular versions of your terms." / https://support.google.com/trends/answer/4355212 : "Search term popularity is relative to the total number of Google searches performed at a specific time, in a specific location." / "If a region on the map isn't highlighted, it doesn't mean there's no interest." / （`seo-standard.md` §2.2 も参照: 0〜100 の相対値、少ない語は 0） |
| Search Console の検索結果のパフォーマンス（クエリ） | 無料（お客様のプロパティ） | **公開後の本命**。実際に表示・クリックされた語 | https://support.google.com/webmasters/answer/17011165 : 正規表現の絞り込み "The RE2 syntax is used." / "Filtering your data by query or URL can affect the report totals due to data truncation and the omission of anonymized queries." / https://support.google.com/webmasters/answer/17010575 : "it omits some queries that are searched a very small number of times." / "The table can display a maximum of 1,000 rows" / "Collected data is usually available in 2–3 days." |
| キーワード プランナー | **Google 広告のアカウントと支払い情報が要る**（`seo-standard.md` §2.2 の引用） | **標準では使わない**。お客様が既に広告アカウントを持ち、本人が操作する場合だけ任意 | — |

注意:
- 検索候補は**検索する人の場所・言語・履歴**で変わる。記録するときは、シークレットウィンドウ（または検索のパーソナライズを切った状態）で、**お客様の地域を想定した語**を入れる。実際の場所の違いは再現できない（限界として記録）。
- 地域の小さな作業名は、トレンドで 0 や空になりやすい。**0 を「誰も検索しない」と読まない**。

### 1.3 手順（1 サイトあたり）

1. **事実表**: 店名・業種・実際の作業の一覧・料金を出すか・所在地・来店型か出張型か・実際に客が来る範囲（お客様に確認）。
2. **聞き取り**: お客様の客が使う言葉を集める（記入用の表 A）。
3. **候補の表**: 行 = 実際の作業、列 = お客様の言い方／一般の言い方／検索候補で出た組み合わせ／トレンドでの比較（記入用の表 B）。
4. **頁の割り当て**: 作業ごとに 1 頁。各頁の「主な意図」「見出しに使う言い方」「title の組み立て」を決める（記入用の表 C）。地域は**トップとアクセスに事実として 1 回**。
5. **お客様の確認**: 表 C をお客様に見せ、やっていない作業・言っていない地域が入っていないか確かめる。
6. **公開 2〜3 か月後**: Search Console のクエリで、表示が多くクリックが少ない語・想定外の語を見る（記入用の表 D）。対応は「実在の作業の説明を足す」「施工実績を増やす」だけ。語の詰め込み・新しい地域の頁はしない。

### 1.4 記入用の表（テンプレート）

**表 A: 聞き取り（お客様の客の言葉）**

| # | 客が言った言葉（そのまま） | どの作業のことか | どこで聞いたか（電話・LINE・来店） | 回数の感覚（多い・時々） |
|---|---|---|---|---|
| 1 | 例: 「新車にガラスのやつをかけたい」 | ボディコーティング | 電話 | 多い |
| 2 | 例: 「飛び石が怖い」 | PPF | 来店 | 時々 |

**表 B: 語の候補（業種 × 地域 × 作業）**

| 実際の作業 | お客様の言い方 | 一般の言い方（業界） | 検索候補で見えた組み合わせ（記録日・条件） | トレンドの比較（期間・地域） | 採る言い方 |
|---|---|---|---|---|---|
| ボディコーティング | ガラスのやつ | ガラスコーティング／セラミックコーティング | 「作業名 料金」「作業名 新車」など（2026-xx-xx、シークレット） | 2 語の相対の比較 | 見出し: ガラスコーティング（本文で別名も説明） |
| PPF | 透明のフィルム | プロテクションフィルム／PPF | … | … | 見出し: プロテクションフィルム（PPF） |

**表 C: 頁の割り当て（1 頁 = 主な意図 1 つ）**

| 頁（URL） | 主な意図（客が知りたいこと） | 見出しの言い方 | title の組み立て | 地域名の扱い | 事実の出どころ（CMS の欄） |
|---|---|---|---|---|---|
| `/` | どこにある・何の店か | 店名＋業種 | `{店名}｜{地域}の{業種}` | 所在地として 1 回 | `shop.*` |
| `/services/coating/` | コーティングの内容・料金の目安 | ガラスコーティング | `{作業名}｜{店名}` | 入れない（店の頁で十分） | `services[]` |
| `/works/{slug}/` | この車にどんな作業をしたか | `{車種}｜{施工種別}` | `{車種}｜{施工種別}の施工実績｜{店名}`（#406 の実装と同じ） | 入れない（同意がある場合だけ本文に） | `works[]` |
| `/access/` | 行き方 | アクセス | `アクセス｜{店名}` | 住所・目印として | `shop.address` |

**表 D: 公開後の見直し（Search Console・月 1 回か 3 か月に 1 回）**

| 期間 | 語句 | 表示回数 | クリック | 表示された頁 | 判断（説明を足す・実績を足す・何もしない） | 担当（お客様／Second Root） |
|---|---|---|---|---|---|---|

- 表 A〜D は案件の `docs/` か、お客様と共有する表計算に置く（形式は案件で決める）。表 D はお客様が自分で埋められるよう、Search Console の画面の手順を 1 枚にして渡す（`seo-standard.md` §10.3）。

### 1.5 業種への当てはめ

| 業種 | 作業の単位（頁の候補） | 地域の書き方 | 聞き取りで多そうな言い方（推定） |
|---|---|---|---|
| 車の手入れ | コーティング・PPF・ラッピング・車内清掃など実際の作業 | 所在地（来店型） | 製品名や「ガラスの」「透明のフィルム」など |
| 飲食・パン | 品の区分・定番 | 所在地・最寄り駅 | 品名・用途（手土産など） |
| 美容・治療院 | 施術の種類 | 所在地 | 悩みの言葉（法規の確認が要る。**未確認**） |
| 工務店・水道（出張型） | 工事の種類 | 実際に行く地域を 1 か所に列挙（地域別の頁は作らない） | 症状の言葉（「水が漏れる」など） |

---

## 2. 問い合わせの導線の標準

### 2.1 電話

- `<a href="tel:+81{市外局番の 0 を除いた番号}">{お客様の表記}</a>`。例: 表示 `012-345-6789` → `href="tel:+81123456789"`。
- 受付の時間を近くに書く（`shop.hours` の 1 か所から全頁へ。頁ごとに違う時間を書かない）。
- 構築の検査: 全頁の `tel:` が空でない・`+81` で始まる・数字だけ、を確かめる（競合調査で、一部のサイトに番号が空の `tel:` や、番号が文字だけの例があった。`seo-competitor-research.md` §2.9）。
- 電話を受けにくいお客様は、導線の順番を「LINE → フォーム → 電話」にしてよい。

### 2.2 メール

- `mailto:` は標準で使える（費用・サーバ不要）。件名を入れた形 `mailto:{address}?subject={件名を URL エンコード}`。
- 迷惑メールの収集への対策（表示の工夫）は任意。完全には防げない（**推定**）。
- 問い合わせ用のアドレスは**お客様のもの**（独自ドメインなら Cloudflare Email Routing で転送も可能。§3.2）。

### 2.3 LINE 公式アカウント

公式（LINE Developers「Share your LINE Official Account」 https://developers.line.biz/en/docs/messaging-api/sharing-bot/ 、参照 2026-11-29）:

- 形: "https://line.me/R/ti/p/{Percent-encoded LINE ID}"。例 "https://line.me/R/ti/p/%40linedevelopers"（`@` は `%40`）。
- 動き: "opens the business profile page of your LINE Official Account when tapped in LINE for iOS or LINE for Android."
- LINE ID: "The text with the at-sign (@) prefix is the LINE ID of your LINE Official Account."
- QR: "Share the QR code for your LINE Official Account on your website or in a printed format." 作り方は LINE Official Account Manager の "Home > Gain friends > "Add friend" tools > Create an "Add friend" QR code"。"You can copy the HTML snippet and paste the code to your website to display the QR code."
- ボタン: "Home > Gain Friends > "Add friend" tools > Create a button. Copy and paste the HTML code into your website to display the button."

標準:
1. **ただのリンク**（`<a href="https://line.me/R/ti/p/%40xxxx">LINE で相談</a>`）を、サイトのデザインのボタンとして置く。LINE が出す HTML の断片（外部の画像・スクリプトを読む可能性がある）は**標準では埋め込まない**（第三者への通信と CSP の変更になる。`seo-standard.md` §9.1）。
2. PC では QR を出してもよい。QR の画像は**お客様が LINE Official Account Manager から保存**し、サイトのリポジトリに画像として置く（外部から読み込まない）。
3. `lin.ee` の短い URL・`page.line.me` の形も実際の店では使われているが、**公式の文書でその形の説明は見つけられなかった（未確認）**。お客様の管理画面が出す URL を使う場合は、押して LINE が開くことを実機で確かめる。
4. 「友だち追加」ボタンの**ロゴ・色・文言の使い方の規則は見つけられなかった（未確認）**。LINE のロゴを使う場合は LINE の規則を確かめるまで使わず、文字のボタン（「LINE で相談」）にする。
5. LINE は「写真を送って相談できる」使い方を添えると、車の手入れ業では役に立つ（競合の 1 件が明示。**推定**）。
6. LINE 公式アカウントは**お客様が作り・管理する**（料金のプランはお客様の判断。月 0 円のプランがあると LINE for Business の頁に記載: https://www.lycbiz.com/jp/manual/OfficialAccountManager/account-settings/ 、参照 2026-11-29。プランの中身は本調査の範囲外）。

### 2.4 置き場所

| 場所 | 標準 | 備考 |
|---|---|---|
| ヘッダ（または最初の画面） | 1 つ（主な導線）。SP では電話の図標か「問い合わせ」 | デザインの方向に合わせる。目立たせるためにデザインを崩さない |
| 各頁の終わり | 電話・LINE・フォーム（またはメール）をまとめて | 本文を読み終えた人のため |
| 施工実績の頁の終わり | 同じ作業のサービス頁・料金頁と、問い合わせ | 競合調査では多数のサイトが実績の頁の終わりに導線を置いていた（`seo-competitor-research.md` §2.6） |
| フッタ | 店名・住所・電話（`tel:`）・受付時間・LINE・地図へのリンク | 全頁で同じ。`shop.*` の 1 か所から |
| 問い合わせ頁 `/contact/` | 全部の方法と、それぞれの向き不向き（急ぎは電話、写真は LINE など） | 計測の単位にもなる（§2.6） |

### 2.5 SP の画面下の固定の帯（任意）

- 競合 6 件中 3 件が持つと推定（`seo-competitor-research.md` §2.6）。
- 標準では**必須にしない**。採るかは、デザインの方向案（`second-root-design-director`）の中で決める。採る場合の条件:
  - 本文・フォームの入力欄・パンくず・Cookie の表示などを**隠さない**。帯の高さの分だけ本文の下に余白を足す（`padding-bottom` と `env(safe-area-inset-bottom)`）。
  - 頁を読み込んだ後に現れて頁がずれる（CLS）ことがない。最初から場所を取るか、`position: fixed` で配置が動かない形。
  - ボタンは 2〜3 個まで。全画面を覆う表示・広告的な点滅・動きはしない。
  - キーボード（入力中）が出たら帯が入力欄に被らない（実機で確認）。
- 採らない場合も、ヘッダと各頁の終わりで導線は足りる。

### 2.6 押しやすさ（アクセシビリティ）

- WCAG 2.2（参照 2026-11-29）
  - SC 2.5.8 Target Size (Minimum)、**Level AA**: "The size of the target for pointer inputs is at least 24 by 24 CSS pixels, except when:"（https://www.w3.org/WAI/WCAG22/Understanding/target-size-minimum.html ）。同頁 "For important links/controls, consider aiming for the stricter 2.5.5 Target Size (Enhanced)."
  - SC 2.5.5 Target Size (Enhanced)、**Level AAA**: "The size of the target for pointer inputs is at least 44 by 44 CSS pixels except when:"（https://www.w3.org/WAI/WCAG22/Understanding/target-size-enhanced.html ）
- 標準: 電話・LINE・フォームの主な導線は **44×44 CSS px 以上**。その他のリンクも 24×24 を下回らない（文中のリンクは例外）。見た目が小さい図標でも、押せる範囲（padding）で確保する。
- 図標だけのボタンには読み上げ用の名前（`aria-label="電話をかける"` など）を付ける。
- 色だけで導線を示さない。文字の対比は既存の基準に従う。

### 2.7 クリックの測り方

- **Cloudflare Web Analytics はクリックを数えられない**。公式 FAQ（https://developers.cloudflare.com/web-analytics/faq/ 、参照 2026-11-29）:
  - "Does Web Analytics support custom events? Not yet, but we may add support for this in the future."
  - "We do not support custom integrations directly with the endpoint: all requests should originate from our beacon JavaScript."
  - UTM などの query string も "do not log query strings"。
  - 数える指標は Visits・Page views・読み込み時間・Core Web Vitals。"Page views - A successful HTTP response with a content-type of HTML."（https://developers.cloudflare.com/web-analytics/data-metrics/high-level-metrics/ ）
  - ほか: "you can access data for the previous six months"、広告ブロックで数えられない場合がある（同 FAQ）。
- **Search Console はサイトの中のクリックを数えない**（Google 検索の結果からサイトへのクリックだけ。`seo-standard.md` §10.1）。
- **Cloudflare Web Analytics を有効にする条件**（owner の判断、PR #407 で `seo-standard.md` に記録）: 標準として採る方針だが、①断片の通信先のホスト名、②CSP への影響、③プライバシー（プライバシーポリシーへの記載を含む）を確かめ、**そのうえでお客様の同意を得た後に**有効にする。条件を満たすまでは、下の表の Web Analytics の行は使わず、お客様のメールの数・電話の記録だけで測る。
- 標準の測り方:

| 何を | どう数える | 道具 |
|---|---|---|
| 問い合わせ頁への到達 | `/contact/` の閲覧数 | Cloudflare Web Analytics（上の確認とお客様の同意の後だけ） |
| フォームの送信 | お客様に届いたメールの数（主）。Web Analytics を有効にした場合は送信完了頁 `/contact/thanks/`（`noindex`、sitemap 外）の閲覧数も | お客様のメール／Web Analytics（同意の後） |
| 電話 | **数えられない**。お客様が月ごとに件数を手で記録 | お客様 |
| LINE | サイトからは**数えられない**。LINE 公式アカウントの管理画面の友だち追加の数などを、お客様が見る（画面の項目は**未確認**） | お客様の LINE の管理画面 |

- `tel:`・LINE のクリックを JS で外部に送る仕組み、Google アナリティクスなど cookie を使う計測は**標準外**（`seo-standard.md` §9.2）。

---

## 3. 問い合わせフォーム（無料・安全・お客様が持てるもの）

### 3.1 選択肢の比較

| 方式 | 費用 | データの置き場所 | お客様が独りで続けられるか | 主な危険 |
|---|---|---|---|---|
| (1) `mailto:` リンク | 0 | 送る人のメール → お客様のメール | ○（何も無い） | 送る人のメールの設定が要る（スマホで開かない人がいる）。入力の型を揃えられない |
| (2) **Cloudflare Pages Functions + Turnstile + Email Service（`send_email`）** | 無料の範囲内（下記） | 送信内容はサーバに保存せず、お客様のメールへ（設計次第） | ○（**お客様名義の Cloudflare アカウント**なら） | Email Sending は **Beta**、1 日の送信の上限の数値が非公開、ドメインを Cloudflare に置く必要（推定）、自動返信は無料では送れない |
| (3) 外部のフォームのサービス（無料枠） | 0（上限あり） | **そのサービスのサーバ（例: 米国）** | △（サービスの継続・規約に依存） | 月 50 件などの上限、データの第三者保管、CSP の変更、規約の変更 |
| (4) Google フォーム等 | 0 | Google | ○ | デザインがサイトと合わない・外部へ遷移。標準では使わない（**推定**の評価） |

#### (2) の公式の事実（参照 2026-11-29）

- Pages Functions の料金: "Requests to your Functions are billed as Cloudflare Workers requests."／無料の 1 日 100,000 件を Workers と分け合う "you could use 50,000 Functions requests and 50,000 Workers requests to use your full 100,000 daily request usage."／"On both free and paid plans, requests to static assets are free and unlimited."（https://developers.cloudflare.com/pages/functions/pricing/ ）
- Workers の無料の制限: "Requests | 100,000/day"、"CPU time | 10 ms"、超えると "Error 1027"（https://developers.cloudflare.com/workers/platform/limits/ ）。店の問い合わせの件数では十分（**推定**）。
- Turnstile: 料金 "Free"、"Free users are limited to 20 widgets per account."、"Unlimited challenges"、"Turnstile can be used independently without requiring other Cloudflare services."（https://developers.cloudflare.com/turnstile/plans/ ）。検証は必ずサーバで: "You must call the Siteverify API to complete your Turnstile implementation. The client-side widget alone does not protect your forms."、宛先 `POST https://challenges.cloudflare.com/turnstile/v0/siteverify`、"Each token is valid for 300 seconds (5 minutes) after generation."（https://developers.cloudflare.com/turnstile/get-started/server-side-validation/ ）。アクセシビリティは概要の頁で "Turnstile is WCAG 2.2 AA compliant."（https://developers.cloudflare.com/turnstile/ 。プランの表は AAA と書き、頁の間で食い違う）
- メールの送信（旧 Email Workers の `send_email` は **Cloudflare Email Service** にまとめられた。旧 URL は新しい頁へ移っている）:
  - "Email Sending Beta sends outbound transactional emails. Available on Free and Paid plans"（https://developers.cloudflare.com/email-service/ ）
  - "On the Workers Free plan, Email Sending sends only to verified destination addresses in your account. Sending to any other recipient requires the Workers Paid plan."（同）
  - 料金: 無料プランは "Free, to verified destination addresses only"、有料は "3,000 included per month, then $0.35 per 1,000 emails"、"Sends to verified destination addresses are free on every plan, including when only Email Routing is configured."（https://developers.cloudflare.com/email-service/platform/pricing/ ）
  - 束縛の設定: `[[send_email]] name = "EMAIL"`。"destination_address: The binding can only send to the single destination address configured here."／"allowed_destination_addresses: The binding can only send to addresses listed in this allowlist."／"The sender address must belong to an onboarded Email Service domain."（https://developers.cloudflare.com/email-service/configuration/send-bindings/ ）
  - 制限: 1 通の宛先 "50 per email"、大きさ "25 MiB"、確認済みの宛先 "Destination addresses per account | 200"、1 日の上限は "New accounts start with a conservative daily quota and scale up over time"（**数値は書かれていない**）。`send_email` で送ったメールは Email Routing の集計で "dropped" と表示されることがある（https://developers.cloudflare.com/email-service/platform/limits/ ）
  - ドメイン: "Choose a domain from your Cloudflare account."。送信用に `cf-bounce` の MX・SPF・DKIM と DMARC の記録を足す（https://developers.cloudflare.com/email-service/configuration/domains/ ）→ ドメインを Cloudflare の DNS に置く必要があると**推定**（「Cloudflare の DNS が必須」という文そのものは見つからなかった）。
- 読み取り: 店の問い合わせフォームは「**訪問者の内容を、店主の 1 つのアドレスに届ける**」用途なので、無料プランの「確認済みの宛先だけ」の制限に合う。一方で、**訪問者への自動返信（控えのメール）は無料プランでは送れない**（訪問者のアドレスは確認済みでないため）。

#### (3) の公式の事実（参照 2026-11-29）

- Formspree: 無料 "limited to 50 submissions/mo"、"Submission Archive | 30 Days"（画面に出るのは 30 日分。"Every submission is stored until you delete it."）、ファイル添付 0（https://formspree.io/plans ）。個人情報は "use technical infrastructure in the US to deliver the Services ... we need to transfer your personal information to the US"（https://formspree.io/legal/privacy-policy 、最終更新 2022-04-24）
- Basin: 無料 "1 form endpoint, 50 submissions /mo, 30-day data retention"、上限を超えても届くが課金 "submissions over your monthly cap will still be delivered. We'll simply keep track and bill for them accordingly."（https://usebasin.com/pricing ）→ 無料のつもりが課金になりうる。データの所在地は頁に書かれていない（**未確認**）
- Web3Forms: 頁の取得が拒否された（HTTP 403）。**未確認**
- 共通: 送られた個人情報を第三者（多くは国外）が保管する。プライバシーポリシーへの記載、CSP の `form-action`（または `connect-src`）の変更が要る。

### 3.2 候補の標準（推奨）

**段階 1（全案件の標準、今すぐ）**: 電話（`tel:`）＋ LINE（ただのリンク）＋ `mailto:`。フォームは置かない。費用 0、第三者への送信 0、お客様が独りで続けられる。

**段階 2（希望する案件、個別承認と試験の後）**: 自前のフォーム。

- 構成: 静的な `/contact/` のフォーム → `POST /api/contact`（Pages Functions）→ Turnstile の siteverify（サーバで）→ 入力の検査（長さ・形式・必須）→ `send_email` で**お客様の確認済みのアドレス 1 つ**（`destination_address` で固定）へ → `/contact/thanks/` へ 303 で移動。
- **お客様名義の Cloudflare アカウント**で、お客様のドメインを使う（Second Root の名義に残さない。`seo-standard.md` §7 の考え方と同じ）。Turnstile の秘密鍵は Pages の環境変数（秘密）に置き、リポジトリに入れない。
- 送信内容は**保存しない**（D1・KV に入れない）。メールだけが記録になる。
- 送る側のアドレスはお客様のドメインの `form@…` など。訪問者のアドレスは本文に書く（`Reply-To` に入れられるかは**未確認**。実装の前に API の頁で確かめる）。
- 迷惑対策: Turnstile（必須）＋見えない罠の欄（honeypot）＋本文の長さの上限＋URL の数の上限。必要なら Cloudflare の rate limiting（無料の範囲は**未確認**）。
- CSP: Turnstile の読み込みに `challenges.cloudflare.com` を `script-src`・`frame-src` に足す必要があると**推定**（実装時に Turnstile の文書で確認）。既存の「店の頁から第三者へ通信しない」検査の例外として、**問い合わせ頁だけ**に限る。
- JS が無くても送れる形（Turnstile は JS が要るので、JS が無い人には電話・LINE・mailto を同じ頁で案内）。

**段階 3（採らない）**: 外部のフォームのサービスを標準にしない。お客様が既に契約していて、データの置き場所を理解している場合だけ、個別承認で。

### 3.3 危険と必要なこと

| 危険 | 内容 | 対策 |
|---|---|---|
| Beta | Email Sending は Beta。仕様・無料の範囲が変わりうる | 導入は個別承認。障害時のために、フォームの近くに電話・LINE・mailto を常に置く。月 1 回、お客様が試しに 1 通送る手順を渡す |
| 1 日の上限 | 新しいアカウントは控えめな上限（数値非公開） | 店の問い合わせの件数なら問題になりにくい（**推定**）。超えたらエラーを表示して電話・LINE へ |
| 届かない・迷惑メール扱い | SPF・DKIM・DMARC の設定次第 | Email Service の設定で記録を足し、公開前に Gmail・携帯キャリアのメール等で受信を試す |
| 集計の表示 | `send_email` のメールが "dropped" と出ることがある | お客様向けの手順書に書いておく（誤解の防止） |
| スパム | 自動の送信 | Turnstile のサーバ検証、honeypot、長さの上限 |
| 個人情報 | 名前・電話・メール・車の情報を受け取る | **プライバシーポリシーの頁が必要**（利用目的・第三者提供・問い合わせ先）。フォームに同意の確認を付ける（競合の 1 件も同意の欄を持つ）。法的な文面は本調査の範囲外（**未確認**） |
| 名義 | Second Root のアカウントで動かすと、引き渡し後にお客様が独りで続けられない | お客様名義の Cloudflare とドメイン。設定の手順書を渡す |
| 自動返信なし | 無料プランでは訪問者に控えを送れない | 送信完了頁に「○営業日以内に返信します。届かない場合は電話へ」と書く |

### 3.4 確認できなかったこと（未確認）と次の確認

1. LINE の `lin.ee`・`page.line.me` の URL の形の公式の説明、友だち追加ボタンのロゴ・文言の規則。
2. LINE 公式アカウントの管理画面で、サイトからの友だち追加の数を見られるか。
3. Email Service の `send_email` で `Reply-To` を設定できるか、1 日の上限の実際の数。
4. Email Service の利用に Cloudflare の DNS（ネームサーバ）が必須か（推定は必須）。
5. Turnstile に必要な CSP のホスト名。
6. Cloudflare の rate limiting の無料の範囲。
7. Web3Forms の無料枠（取得が拒否された）。Basin のデータの所在地。
8. 問い合わせフォームのプライバシーポリシーの法的な要件。

### 3.5 owner の判断が要ること

- 段階 2（自前のフォーム）を標準の選択肢にするか。する場合、Beta のサービスを使うことの了承と、試験の案件。
- お客様名義の Cloudflare アカウントの作成を、お客様にどこまで手伝うか（一括の料金の範囲）。
- SP の固定の帯を、デザインの方向案の中の任意の部品として認めるか。

---

## 出典（参照日はすべて 2026-11-29）

- Google 検索のスパムに関するポリシー: https://developers.google.com/search/docs/essentials/spam-policies
- Google オートコンプリートの仕組み: https://support.google.com/websearch/answer/7368877
- 関連する検索（Google 検索ヘルプ）: https://support.google.com/websearch/answer/106230
- Google トレンド: https://support.google.com/trends/answer/4359550 、https://support.google.com/trends/answer/4355212
- Search Console: https://support.google.com/webmasters/answer/7576553 、https://support.google.com/webmasters/answer/17011165 、https://support.google.com/webmasters/answer/17010575
- LINE Developers: https://developers.line.biz/en/docs/messaging-api/sharing-bot/ 、https://developers.line.biz/en/docs/line-social-plugins/install-guide/using-add-friend-buttons/
- LINE for Business（LY）: https://www.lycbiz.com/jp/manual/OfficialAccountManager/account-settings/
- WCAG 2.2: https://www.w3.org/WAI/WCAG22/Understanding/target-size-minimum.html 、https://www.w3.org/WAI/WCAG22/Understanding/target-size-enhanced.html
- Cloudflare Web Analytics: https://developers.cloudflare.com/web-analytics/faq/ 、https://developers.cloudflare.com/web-analytics/data-metrics/high-level-metrics/
- Cloudflare Pages Functions / Workers: https://developers.cloudflare.com/pages/functions/pricing/ 、https://developers.cloudflare.com/workers/platform/limits/
- Cloudflare Turnstile: https://developers.cloudflare.com/turnstile/ 、https://developers.cloudflare.com/turnstile/plans/ 、https://developers.cloudflare.com/turnstile/get-started/server-side-validation/
- Cloudflare Email Service: https://developers.cloudflare.com/email-service/ 、https://developers.cloudflare.com/email-service/platform/pricing/ 、https://developers.cloudflare.com/email-service/platform/limits/ 、https://developers.cloudflare.com/email-service/configuration/send-bindings/ 、https://developers.cloudflare.com/email-service/configuration/domains/ 、https://developers.cloudflare.com/email-service/api/send-emails/workers-api/
- Formspree: https://formspree.io/plans 、https://formspree.io/legal/privacy-policy
- Basin: https://usebasin.com/pricing
- Web3Forms: https://web3forms.com/pricing （HTTP 403 で取得できず）
