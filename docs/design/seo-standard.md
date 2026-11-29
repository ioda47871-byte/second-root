# 店舗サイトの検索対策の標準（SEO standard）

- 位置づけ: Issue #380（DEV-380）の関連。Second Root が作る小さな店舗・事業者のサイト（Git の CMS = Sveltia CMS + Sveltia CMS Additions、Cloudflare Pages、JSON の content から静的に構築）に、**業種を問わず**当てはめる検索対策の標準仕様。
- 目的: デザインが良いだけでなく、**お客様が更新を続けるほど検索からの訪問が育つ**サイトにする。そのために「Google の指針に合う実装」「実在の事実だけから作る中身」「更新が品質を落とさない CMS の仕組み」を一つの規則にまとめる。
- 調べ方: Google 検索セントラル・Search Console ヘルプ・ビジネスプロフィール ヘルプ・schema.org・Google 広告ヘルプなどの**公式の一次情報だけ**を読んだ。サインイン・アカウント作成・送信は一切していない。**参照日はすべて 2026-11-29**。引用は英語の原文のまま（一部は取得道具の都合で 125 字ほどで切れており、その場合は「...」で示す）。公式に書かれていない事項は **未確認** と書く。
- 実在の顧客（実際の店）の名前は出さない。例は「架空の車の手入れ店」で書く。
- この文書は**技術の仕様**であり、営業で約束してよいこと（§12）とは分けて書く。

## 0. 要点（1 頁で）

| 領域 | 標準 | 根拠 |
|---|---|---|
| 中身 | 実在の店の事実と実際の作業だけで頁を作る。地名や車種だけ差し替えた量産頁・架空の事例・口コミは作らない | 有用なコンテンツ・スパムポリシー（§1） |
| title / description | CMS の実在の欄から頁ごとに組み立てる。**Google は長さを決めていない**。同じ文の使い回しを避ける | title link・snippet（§3） |
| canonical | 全公開頁に絶対 URL の自己参照 canonical。sitemap と一致させる | 正規化（§3） |
| sitemap / robots | 索引させる公開頁だけを sitemap に。`lastmod` は本当に中身が変わった日。`/admin/` は sitemap に入れない | sitemap・robots（§4） |
| 構造化データ | `LocalBusiness` の最も具体的な下位型（例: `AutoRepair`・`AutoWash`）＋ `BreadcrumbList`。住所・電話・営業時間は確認済みの事実だけ。**自店の口コミの星は付けない** | 構造化データ指針・LocalBusiness・review snippet（§5） |
| 画像 | alt は CMS の実在の説明から。CSS 背景でなく `<img>`。最初に見える画像は遅延読み込みしない | 画像 SEO・lazy loading（§6） |
| Search Console | **お客様の Google アカウント**が確認済みの所有者。Second Root は委任の所有者かユーザーで入り、引き渡し時に自分の確認用トークンを外す | Search Console ヘルプ（§7） |
| ビジネスプロフィール | お客様が作り・確認し・管理する。店名・住所・電話をサイトと一致させる | GBP ヘルプ（§8） |
| 問い合わせ | `tel:` と問い合わせ導線を各頁に。計測は cookie を使わない方法で | §9 |
| 成果の測り方 | Search Console の表示回数・クリック・検索語句・頁を月 1 回、お客様が読める 1 枚にする | Performance レポート（§10） |
| 約束しないこと | 順位・訪問数・期日の保証はしない | §12 |

---

## 1. Google の指針に合う実装の仕様（すること・決してしないこと）

### 1.1 根拠（引用）

- SEO スターターガイド（https://developers.google.com/search/docs/fundamentals/seo-starter-guide 、参照 2026-11-29）
  - "The length of the content alone doesn't matter for ranking purposes (there's no magical word count target, minimum or maximum..."
  - "Google Search doesn't use the keywords meta tag."
  - "Having duplicate content on your site is not a violation of our spam policies, but it can be a bad user experience..."
- 有用で信頼できる、ユーザー第一のコンテンツ（https://developers.google.com/search/docs/fundamentals/creating-helpful-content 、参照 2026-11-29）
  - "People-first content means content that's created primarily for people, and not to manipulate search engine rankings."
  - "Are you writing to a particular word count because you've heard or read that Google has a preferred word count? (No, we don't.)"
  - "Are you changing the date of pages to make them seem fresh when the content has not substantially changed?"
  - "Fabricating creator profiles (such as by using AI-generated headshots, made-up names, or false credentials..." は「a form of deception」とされる。
- スパムに関するポリシー（https://developers.google.com/search/docs/essentials/spam-policies 、参照 2026-11-29）
  - 大量生成: "Scaled content abuse is when many pages are generated for the primary purpose of manipulating search rankings and not helping users." 例に "Using generative AI tools or other similar tools to generate many pages without adding value for users"。
  - 誘導頁: "Doorway abuse is when sites or pages are created to rank for specific, similar search queries." 例に "Having multiple domain names or pages targeted at specific regions or cities that funnel users to one page"。
  - キーワードの詰め込みの例: "Blocks of text that list cities and regions that a web page is trying to rank for"
  - 無断転載: "Republishing content from other sites without adding any original content or value, or even citing the original source"
  - 詐欺: "intentionally displaying false information about a business or service"
  - 隠しテキストの注記: アコーディオン・タブ・スライダー・読み上げ専用の文は "don't violate our policies."

### 1.2 すること（MUST）

1. **全公開頁が静的 HTML で中身を持つ**（構築時に JSON から HTML を作る。JS の描画に頼らない）。本文・見出し・画像の `src`・構造化データは最初の HTML に入れる。
2. **スマホで同じ中身**。レスポンシブの 1 つの HTML で作る。モバイル優先インデックスの公式: "Google uses the mobile version of a site's content, crawled with the smartphone agent, for indexing and ranking." "Google recommends Responsive Web Design because it's the easiest design pattern to implement and maintain."（https://developers.google.com/search/docs/crawling-indexing/mobile/mobile-sites-mobile-first-indexing 、参照 2026-11-29）。PC だけ・SP だけの本文や alt や構造化データを作らない（同頁 "Make sure that your mobile and desktop sites have the same structured data." / "Make sure that the mobile site has the same alt text for images as the desktop site."）。
3. **HTTPS の 1 つの正規 URL**。独自ドメインがあれば `*.pages.dev` からは独自ドメインへ 301（§3.4）。
4. **頁ごとの `<title>`・`meta description`・自己参照 canonical**（§3）。
5. **sitemap.xml と robots.txt を構築で自動生成**（§4）。
6. **構造化データは見える中身と一致**し、確認済みの事実だけ（§5）。
7. **画像は `<img>` で、alt・寸法・適切な遅延読み込み**（§6）。
8. **見出しは中身の構造どおり**（h1 は頁に 1 つを基本）。公式は "There's also no magical, ideal amount of headings a given page should have."（スターターガイド）とし、数の決まりは無い。
9. **内部リンクは正規 URL へ**、文字のリンク（「施工実績を見る」など中身が分かる文言）。
10. **消した頁は 404（または 410）を返す**（§11.3）。

### 1.3 決してしないこと（MUST NOT）

| 禁止 | 理由（公式） |
|---|---|
| 地名・車種・業種名だけ差し替えた頁を量産する（「○○市 コーティング」頁を市町村ごとに作る等） | scaled content abuse・doorway abuse |
| 対応地域の市町村名を本文や footer に羅列する | キーワードの詰め込みの例に明記 |
| 架空の施工事例・架空のお客様の声・架空のスタッフ・AI の顔写真 | "Fabricating creator profiles ... a form of deception"、"intentionally displaying false information about a business or service" |
| 自店のサイトに星評価の構造化データを付ける | §5.4 |
| 中身が変わっていないのに日付だけ更新する（`lastmod` 含む） | 有用なコンテンツの問い、sitemap の `lastmod` の条件 |
| 他店・メーカーの文章をそのまま載せる | 無断転載 |
| `meta keywords` に頼る | "Google Search doesn't use the keywords meta tag." |
| 本文の文字数を目標にして水増しする | "No, we don't."（有用なコンテンツ） |
| 見えない文字・背景と同色の文字でキーワードを入れる | 隠しテキスト（ただしアコーディオン等は違反ではない） |
| robots.txt で正規化や索引の除外をする | §3・§4 |

### 1.4 技術の可否と営業の主張の分離

- 上の MUST は**実装として確実にできる**（静的構築・テンプレート・構築の検査で強制できる）。
- 「これで上位に出る」は**主張できない**（§12）。Google 自身が E-E-A-T について "While E-E-A-T itself isn't a specific ranking factor..."（有用なコンテンツの頁）と書き、順位の仕組みを約束していない。

---

## 2. キーワードの調べ方（業種 × 地域 × 作業、無料の道具と実在の情報で）

### 2.1 原則

- **お客様が実際に提供している作業・実際に来る地域・実際にお客様が使う言葉**からだけ候補を作る。やっていない作業、行っていない地域の語は頁に入れない（入れると §1.3 の誘導頁・虚偽に近づく）。
- 調べた結果は「どの頁で何を説明するか」の判断に使う。**キーワードの数だけ頁を作らない**。1 つの作業を 1 つの頁でしっかり説明する。

### 2.2 道具と公式の扱い

| 道具 | 費用・前提 | 使い方 | 根拠 |
|---|---|---|---|
| お客様への聞き取り（問い合わせの電話・メール・来店時に言われた言葉） | 無料 | 「お客様は何と言って問い合わせてくるか」を 10〜30 語集める。最も確かな一次情報 | — |
| Google 検索の候補・関連する検索 | 無料・サインイン不要 | 作業名＋地域名で入れて、候補と「関連する検索」を記録。人の手で見る（自動取得はしない） | 公式の説明頁は読んでいない（**未確認**） |
| Google トレンド | 無料 | 作業名の言い方の比較（例: 「コーティング」と「ガラスコーティング」）、季節の山。**検索の件数ではなく相対値**として読む | https://support.google.com/trends/answer/4365533 （参照 2026-11-29）: "Google Trends normalizes search data to make comparisons between terms easier." / "The resulting numbers are then scaled on a range of 0 to 100 based on a topic’s proportion to all searches on all topics." / "Trends only shows data for popular terms, so search terms with low volume appear as "0."" → 地域の小さな作業名は 0 になりやすく、「0 = 誰も検索しない」とは読まない |
| Search Console の「検索結果のパフォーマンス」→ クエリ | 無料（お客様のプロパティ） | **公開後の本命**。実際に表示された語句・クリックされた語句。the "queries" dimension groups your data by the search query users typed.（https://support.google.com/webmasters/answer/7576553 、参照 2026-11-29） | §10 |
| キーワード プランナー | **Google 広告のアカウントが要る**。公式: "You must complete your account setup by entering your billing information to access basic features like "Get ideas for new keywords"."（https://support.google.com/google-ads/answer/7337243 、参照 2026-11-29） | **標準では使わない**。お客様が既に広告アカウントを持ち、本人が操作する場合だけ任意。Second Root がアカウントを作ったり支払い情報を入れたりしない | — |

### 2.3 手順（1 サイトあたり）

1. **事実表を作る**（既存の事実パック・Identity Lock と同じ扱い）: 店名・業種・実際の作業の一覧・料金の有無・実際の所在地・来店型か出張型か・実際に受けている地域（お客様に確認）。
2. **語の候補表**: 行 = 実際の作業、列 = 「お客様の言い方」「一般的な言い方」「地域の言い方（市区町村・駅・地域名。**実際に客が来る範囲**だけ）」。
3. 候補を検索候補・トレンドで見て、**一般に使われる言い方**を頁の見出しや title の作業名に採る（例: 社内の呼び名でなく、お客様と検索で共通の呼び名）。
4. **頁の割り当て**: 作業ごとに 1 頁（実際の説明・工程・所要時間・料金の目安・実例写真があるものだけ。§11 の品質の門）。地域は**店の頁（トップ・アクセス）に 1 回、事実として**書く（「○○市△△町にあります。周辺の□□市からもお越しいただいています」はお客様が事実と確認した場合だけ）。地域ごとの頁は作らない。
5. 公開 2〜3 か月後、Search Console のクエリで表示されている語を見て、**実在の作業の説明を足す**か、**お客様に書いてもらう**（施工実績の説明など）。順位を上げるための語の詰め込みはしない。

### 2.4 業種への一般化

| 業種 | 作業の単位（頁の候補） | 地域の書き方 |
|---|---|---|
| 車の手入れ・修理 | コーティング・車内清掃・板金など、実際に受ける作業 | 店の所在地（来店型） |
| 飲食・パン | 定番の品・メニューの区分（品ごとの頁は中身が十分な場合だけ） | 店の所在地・最寄り駅 |
| 美容・治療院 | 施術の種類 | 店の所在地 |
| 工務店・水道・電気（出張型） | 工事の種類 | 実際に出張する地域を 1 か所に事実として列挙（羅列で頁を埋めない。地域別頁は作らない） |

---

## 3. 頁ごとの title・meta description・canonical の規則

### 3.1 根拠（引用）

- title link（https://developers.google.com/search/docs/appearance/title-link 、参照 2026-11-29）
  - "Make sure every page on your site has a title specified in the <title> element."
  - "While there's no limit on how long a <title> element can be, the title link is truncated in Google Search results as needed..."
  - "Avoid repeated or boilerplate text in <title> elements."
  - "Long text in the <title> element that varies by only a single piece of information ("boilerplate" titles) is also bad"
  - 店名: "consider including just your site name at the beginning or end of each <title> element, separated ... with a delimiter"
  - Google は title が中身と合わない・古い・定型だと書き換えることがある（`<title>`・h1・og:title・WebSite 構造化データなどを使う）。
- スニペット（https://developers.google.com/search/docs/appearance/snippet 、参照 2026-11-29）
  - "There's no limit on how long a meta description can be, but the snippet is truncated in Google Search results as needed..."
  - "Identical or similar descriptions on every page of a site aren't helpful when individual pages appear in search results."
  - "Use site-level descriptions on the main home page or other aggregation pages, and use page-level descriptions everywhere else."
  - "programmatic generation of the descriptions can be appropriate and are encouraged." / "Good descriptions are human-readable and diverse."
  - "meta descriptions comprised of long strings of keywords don't give users a clear idea of the page's content"
- スターターガイド: "a good title is unique to the page, clear and concise, and accurately describes the contents of the page." / "A good meta description is short, unique to one particular page, and includes the most relevant points of the page."
- 正規化（https://developers.google.com/search/docs/crawling-indexing/consolidate-duplicate-urls 、参照 2026-11-29）
  - "Use absolute paths rather than relative paths with the rel="canonical" link element."
  - "The rel="canonical" link element is only accepted if it appears in the <head> section of the HTML"
  - "Do include a rel="canonical" link on the canonical page itself (also known as a self-referential canonical)."
  - "Don't use the robots.txt file for canonicalization purposes."
  - "don't specify one URL in a sitemap, but a different URL for that same page using rel="canonical""

### 3.2 長さの扱い

- **Google は title にも description にも長さの上限・下限を決めていない**（上の引用）。表示では必要に応じて切られる。
- Second Root の運用目安（**Google の規則ではなく社内の目安**）: title は頁の固有の部分を前に置き、店名は後ろに。description は 1〜2 文で、その頁にしか無い事実を最初の文に入れる。「何文字」は Google の基準として書かない・説明しない。
- 短すぎる description（1 語だけ等）は公式の悪い例（"too short"）。

### 3.3 テンプレート（CMS の実在の欄から）

欄の名前は `cms-sveltia-evaluation.md` の設定案（`shop.json`・`works/*.json`・`news/*.json`）に合わせた例。業種が変わっても「頁の固有の事実 → 店名」の順は同じ。

| 頁 | title | meta description | 入力の欄 |
|---|---|---|---|
| トップ | `{店名}｜{地域}の{主な業種}`（地域・業種は事実表で確定した語） | 店の紹介文（事実表から作り、お客様が確認した文）。**サイト全体の説明はここだけ** | `shop.name`・事実表 |
| 作業の頁 | `{作業名}｜{店名}` | その作業の実際の説明の冒頭（工程・所要時間・料金の目安など、ある事実だけ） | 作業の欄（作業の collection を作る場合） |
| 施工実績の一覧 | `施工実績｜{店名}` | 実績の件数や最近の作業の種類から組み立て（例: 「{最近の作業名}など、実際に手がけた作業の写真」）。一覧は集約頁なので site-level でも可 | `works[]` |
| 施工実績の個別（品質の門を通ったものだけ） | `{車種}｜{施工種別}の施工実績｜{店名}`（実装 `seo.ts` と同じ。2026-11-29 に前の版の `{vehicle}の{service}｜{店名}` から更新） | `description` の先頭（無ければ頁を作らない。§11） | `vehicle`・`service`・`description` |
| お知らせの個別 | `{title}｜{店名}` | `body` の先頭 | `title`・`body` |
| アクセス・営業時間 | `アクセス・営業時間｜{店名}` | 住所と営業時間の事実から組み立て（公式の良い例も営業時間と所在地を含む） | `shop.address`・`shop.hours` |
| プライバシー等 | `{頁名}｜{店名}` | 省略可（Google が本文から作る） | — |

規則:

1. **同じ title / description を 2 頁以上に出さない**。構築で全頁を比較し、重複があれば構築を失敗させる（検査 `seo:unique-head`）。
2. 欄が空のときに「—」や定型文で埋めない。**埋められない頁は作らない**か、title を作業名＋店名だけにする。
3. **欄の値はそのまま使い、語を足さない**（地名や「格安」「No.1」などを自動で付けない）。最上級・比較の表現は、お客様が根拠を示した場合だけ人の手で書く。
4. HTML の特殊文字はエスケープ。改行は空白に。
5. `og:title`・`og:description` は同じ値（Google が title の材料に使うことがある）。

### 3.4 canonical

1. 全公開頁の `<head>` に**絶対 URL の自己参照 canonical**（`https://{正規ホスト}/{path}`）。
2. 正規ホストは構築の設定 1 か所（例: `SITE_ORIGIN`）で決め、canonical・sitemap・構造化データの `url`・OGP はすべてそこから作る。**sitemap と canonical の URL を必ず一致**させる（構築の検査）。
3. 末尾の `/` の有無・`index.html` の有無は 1 つに統一し、内部リンクも同じ形にする。
4. 独自ドメインを使うときは `*.pages.dev` から独自ドメインへの **301** を設定（canonical より強い合図。公式は redirect と rel=canonical を "strong"、sitemap を "weak" とする）。Cloudflare Pages での具体の設定方法は §13 を参照（Cloudflare の文書の確認状況による）。
5. noindex の頁には canonical を付けない（公式は noindex で正規を選ぶことを勧めていない）。

---

## 4. sitemap.xml と robots.txt の生成規則

### 4.1 根拠（引用）

- sitemap（https://developers.google.com/search/docs/crawling-indexing/sitemaps/build-sitemap 、参照 2026-11-29）
  - "All supported formats limit a single sitemap to 50MB (uncompressed) or 50,000 URLs."
  - "Google ignores <priority> and <changefreq> values."
  - "Google uses the <lastmod> value if it's consistently and verifiably (for example by comparing to the last modification of the page) accurate."
  - "The <lastmod> value should reflect the date and time of the last significant update to the page."（著作権表示の年の更新は significant ではない、と同頁）
  - "Use fully-qualified, absolute URLs in your sitemaps."
  - "choose the URL you prefer and include that in the sitemap instead of all URLs that lead to the same content."
  - robots.txt に `Sitemap: https://example.com/my_sitemap.xml` と書ける。送信は "merely a hint"。
- robots.txt（https://developers.google.com/search/docs/crawling-indexing/robots/intro 、参照 2026-11-29）
  - "it is not a mechanism for keeping a web page out of Google."
  - "A page that's disallowed in robots.txt can still be indexed if linked to from other sites."
- noindex（https://developers.google.com/search/docs/crawling-indexing/block-indexing 、参照 2026-11-29）
  - "For the noindex rule to be effective, the page or resource must not be blocked by a robots.txt file"
  - "If the page is blocked by a robots.txt file or the crawler can't access the page, the crawler will never see the noindex rule"
  - "Specifying the noindex rule in the robots.txt file is not supported by Google."
  - 書き方は `<meta name="robots" content="noindex">` か HTTP 応答ヘッダ `X-Robots-Tag: noindex`。

### 4.2 sitemap.xml の規則

1. 構築時に**実際に出力した HTML の一覧**から作る（手書きしない）。
2. 入れる: 索引させる公開頁だけ（`noindex` でない・200 を返す・canonical が自分自身）。
3. 入れない: `/admin/`、`visible: false` の項目、品質の門（§11）を通らない頁、`/thanks` などの完了頁、テスト・試行用の頁と画像、404 頁、リダイレクト元。
4. `<loc>` は §3.4 の正規ホストの絶対 URL。
5. `<lastmod>`: **その頁の中身の元になった content の最終の実質的な変更日**。求め方は「その頁が読む JSON の git の最終コミット日」の最大値（`git log -1 --format=%cI -- <files>`）。構築日やデザインだけの変更日は使わない。トップ頁のように多くの JSON を読む頁は、表示に使う欄が変わったときだけ更新されるよう、頁ごとに読む JSON を決めておく。確信が持てなければ `<lastmod>` を**省く**（不正確な値より良い）。
6. `<priority>`・`<changefreq>` は出さない（無視されるため）。
7. 50,000 URL / 50MB を超えることは小さな店では想定しないが、構築で超えたら失敗させる。
8. 画像の sitemap 拡張は任意（§6.5）。

### 4.3 robots.txt の規則（本番のサイト）

```
User-agent: *
Allow: /

Sitemap: https://{正規ホスト}/sitemap.xml
```

- `/admin/` は **robots.txt で拒否しない**。理由: 拒否すると `/admin/` の `noindex` が読まれず、外部からリンクされると URL だけが索引に出うる（上の引用）。`/admin/` は `<meta name="robots" content="noindex, nofollow">` と `X-Robots-Tag: noindex`（Cloudflare Pages の `_headers` で付ける。設定の書式は §13 を参照）で外す。これは既存の `DEV-196-demo-admin-spec.md` §11.2 の判断（noindex の頁を robots.txt で拒否しない）と同じ。
- `Disallow` は「クロールさせる意味が無く、かつ索引にも出たことが無い」大量の URL（検索結果の頁など）にだけ使う。小さな店のサイトでは通常不要。

### 4.4 デモサイト・試作・プレビューの規則

依頼文の「デモサイトは全頁 noindex ＋ Disallow」について、Google の文書上の矛盾があるため、次のように整理する。

- **矛盾**: `Disallow: /` にすると Googlebot は頁を読まず、`noindex` を見ない。そのため外部からリンクされたデモの URL が「説明なしの URL だけ」の形で索引に残りうる（§4.1 の引用）。
- **標準（推奨）**:
  1. デモ・試作・`*.pages.dev` のプレビューは全応答に `X-Robots-Tag: noindex, nofollow, noarchive`＋HTML に `<meta name="robots" content="noindex, nofollow">`。
  2. robots.txt は **`Disallow` しない**（noindex を読ませる）。sitemap は置かない。
  3. 公開前の顧客デモで本当に見せたくないものは、検索対策ではなく**アクセス制限**（URL を推測できない token・期限・取り消し。既存の `/demo/[publicToken]` と同じ扱い）で守る。
- **`Disallow: /` は使わない（決定済み、§14-1）**: デモ・検証用のホストも noindex のヘッダと meta robots だけで外す。検索に出してはいけない非公開の情報は、検索の設定ではなくアクセスの制限で守る。
- 本番へ切り替えるときは noindex ヘッダとデモ用 robots.txt を**必ず外す**（構築の設定 `SITE_MODE=production|demo` で切り替え、本番で noindex が残っていたら構築を失敗させる検査を入れる）。逆に demo で noindex が無ければ失敗させる。

---

## 5. 構造化データ（地域の店に合う型）

### 5.1 根拠（引用）

- 構造化データの一般的なガイドライン（https://developers.google.com/search/docs/appearance/structured-data/sd-policies 、参照 2026-11-29）
  - "Don't mark up content that is not visible to readers of the page."
  - "Don't mark up irrelevant or misleading content, such as fake reviews or content unrelated to the focus of a page."
  - "Don't use structured data to deceive or mislead users."
  - "Your structured data must be a true representation of the page content."
  - "Try to use the most specific applicable type and property names defined by schema.org for your markup."
  - JSON-LD が推奨。"All image URLs specified in structured data must be crawlable and indexable."
- LocalBusiness（https://developers.google.com/search/docs/appearance/structured-data/local-business 、参照 2026-11-29）
  - **必須**: `address`（PostalAddress）、`name`。
  - **推奨**: `aggregateRating`、`department`、`geo`（緯度経度）、`menu`、`openingHoursSpecification`、`priceRange`、`review`、`servesCuisine`、`telephone`、`url`。
  - "Use the most specific LocalBusiness sub-type possible"。複数の業種は配列で（"specify them as an array (additionalType isn't supported)"）。
  - `aggregateRating`・`review`: "This property is only recommended for sites that capture reviews about other local businesses"
  - geo: "The precision must be at least 5 decimal places." / telephone: "Be sure to include the country code and area code in the phone number." / priceRange: "This field must be shorter than 100 characters."
  - 営業時間: 24 時間は opens `00:00`・closes `23:59`、終日休みは opens・closes ともに `00:00`、季節の時間は `validFrom`・`validThrough`。
- review snippet（https://developers.google.com/search/docs/appearance/structured-data/review-snippet 、参照 2026-11-29）
  - "If the entity that's being reviewed controls the reviews about itself, their pages that use LocalBusiness or any other type..." "...of Organization structured data are ineligible for star review feature."
  - 例: "...through an embedded third-party widget (for example, Google Business reviews or Facebook reviews widget)."
- パンくず（https://developers.google.com/search/docs/appearance/structured-data/breadcrumb 、参照 2026-11-29）
  - "define a BreadcrumbList that contains at least two ListItems."
  - `ListItem` の必須: `item`・`name`・`position`（最後の項目は `item` 省略可）。
  - "We recommend providing breadcrumbs that represent a typical user path to a page, instead of mirroring the URL structure."
- schema.org（V30.1、参照 2026-11-29）
  - https://schema.org/AutoRepair "Car repair business." 階層: Thing > Organization（および Place）> LocalBusiness > AutomotiveBusiness > AutoRepair。
  - https://schema.org/AutoBodyShop "Auto body shop."（同じ階層）
  - https://schema.org/AutoWash "A car wash business."（同じ階層。**型は存在する**）
  - https://schema.org/Service Thing > Intangible > Service。`provider`・`serviceType`・`areaServed`・`offers`・`hasOfferCatalog`・`hoursAvailable` など。
  - https://schema.org/ImageObject Thing > CreativeWork > MediaObject > ImageObject。`contentUrl`・`caption`・`width`・`height`・`creator`・`license`・`representativeOfPage`。
  - https://schema.org/BreadcrumbList Thing > Intangible > ItemList > BreadcrumbList。

### 5.2 型の選び方

| 事業 | 型（例） | 備考 |
|---|---|---|
| 車の手入れ（コーティング・洗車・車内清掃） | `AutoWash`、作業が修理・板金を含むなら `["AutoWash","AutoBodyShop"]` や `AutoRepair` を**実際の業務に合わせて**配列で | schema.org に「ディテイリング」専用の型は無い（**未確認**: 該当する型の記載を見つけていない）。実態より大きく見せる型（修理をしないのに `AutoRepair`）は付けない |
| 迷ったとき | 親の `AutomotiveBusiness`、さらに迷えば `LocalBusiness` | 「最も具体的で、かつ正しい」もの |
| 他業種 | `Bakery`・`Restaurant`・`HairSalon`・`Plumber`・`Electrician` など schema.org の下位型 | 型名は schema.org で実在を確認してから使う（構築の許可一覧に入れる） |

### 5.3 出す場所と項目

- **トップ頁（またはアクセス頁）に 1 つ**の店の JSON-LD（`@type` は上の型、`@id` は `https://{正規ホスト}/#business`）。他の頁は `@id` で参照するだけにし、店の情報を頁ごとに重複して書かない。

| 項目 | 出す条件 | 元の欄 |
|---|---|---|
| `name` | 必須。看板・GBP と同じ実名 | `shop.name`（readonly） |
| `address`（`PostalAddress`: `postalCode`・`addressRegion`・`addressLocality`・`streetAddress`・`addressCountry: "JP"`） | 必須（来店型）。**お客様が確認した住所だけ**。**住所を公開しない店は LocalBusiness の構造化データを原則として出さない**。非公開の住所は HTML にも JSON-LD にも含めない（決定済み、§14-2）。パンくずなど他の適切な構造化データは検討してよい | `shop.address`（構造化した欄に分けることを推奨。今の 1 行の欄から自動で分割しない） |
| `telephone` | 電話を公開している場合だけ。`+81-` の国番号つきに構築で変換 | `shop.phone` |
| `url` | 正規ホストのトップ | 構築の設定 |
| `openingHoursSpecification` | 営業時間を公開している場合だけ。`hours[]` から曜日ごとに。`closed: true` は opens・closes `00:00`。臨時休業（`specialClosures`）は `validFrom`・`validThrough` に同じ日を入れて休みとする（公式の季節の時間の書き方の応用。臨時休業への適用例は公式に**未確認**）。過ぎた日付は出さない | `shop.hours`・`shop.specialClosures` |
| `geo` | **お客様が確認した**座標がある場合だけ（小数 5 桁以上）。住所から推定して入れない | 事実表 |
| `image`・`logo` | 店が権利を持つ実際の写真・ロゴ。クロールできる URL | `media/` |
| `priceRange` | 料金を公開している場合だけ、100 字未満 | 事実表 |
| `sameAs` | お客様の実在の公式 SNS・GBP の URL（お客様が確認したもの） | 事実表 |
| `aggregateRating`・`review` | **出さない**（§5.4） | — |

- **作業の頁**: `Service`（`name`・`description`・`provider: {"@id": ".../#business"}`・`serviceType`・料金を公開していれば `offers`）。`Service` は Google の rich result の対象としての文書は無い（**未確認**: Service 用の Google の機能ページを見ていない）。中身の説明として正しい場合に限り付け、付けないことも可。
- **全頁（トップ以外）**: `BreadcrumbList`（2 項目以上、画面に見えるパンくずと同じ）。
- **施工実績の個別頁**: 写真は `<img>` と alt で十分。`ImageObject` を付ける場合は `contentUrl`・`caption`（= 画面の説明）・`creator`（店）だけ。撮影日・位置などの Exif 由来の値は入れない（WebP 化で Exif が無いことは既存の試行記録どおり）。

### 5.4 決してしないこと

- **自店の口コミ・星評価の構造化データ**（`aggregateRating`・`review`）を付けない。公式: 自分で管理する口コミは星の表示の対象外で、GBP や Facebook の口コミの埋め込みも同じ（§5.1）。架空の口コミは "fake reviews" として明確に禁止。
- 画面に無い情報（住所・電話・料金・営業時間）を構造化データだけに書かない。
- 未確認の住所・電話・営業時間を推測で埋めない。**欄が空なら項目ごと出さない**。
- 実態と違う型（修理しないのに `AutoRepair` 等）、行っていない地域の `areaServed`。

### 5.5 構築の検査

- JSON-LD は**構築のテンプレートだけが作る**（CMS の自由な文字欄から JSON-LD を直接書かせない）。
- 値は JSON として正しくエスケープ（`</script>` を含む文字を無害化）。
- 構造化データに出した値が同じ頁の HTML の本文に存在することを検査（住所・電話・営業時間）。
- 公開前に Google のリッチリザルト テストで確認（人の手。ツールの URL と挙動は**未確認**、この調査では開いていない）。

---

## 6. 画像検索と表示速度

### 6.1 根拠（引用）

- 画像 SEO（https://developers.google.com/search/docs/appearance/google-images 、参照 2026-11-29）
  - "Google doesn't index CSS images."
  - "The most important attribute when it comes to providing more metadata for an image is the alt text"（詰め込みは "may cause your site to be seen as spam."）
  - "When possible, use filenames that are short, but descriptive."（`my-new-black-kitten.jpg` を `IMG00023.JPG` より良い例として挙げる）
  - "We recommend that you always specify a fallback URL using the src attribute."（srcset・picture のとき）
  - 対応形式: "BMP, GIF, JPEG, PNG, WebP, SVG, and AVIF." "It's also a good idea to have the extension of your filename match with the file type."
  - "consistently reference the image with the same URL"
- 遅延読み込み（https://developers.google.com/search/docs/crawling-indexing/javascript/lazy-loading 、参照 2026-11-29）
  - "make sure that your lazy-loading implementation loads all relevant content whenever it is visible in the viewport."
  - "Don't add lazy-loading to content that is likely to be immediately visible when a user opens a page."
- モバイル: "Don't lazy-load primary content upon user interaction." / "Don't use URLs that change every time the page loads for images."
- Core Web Vitals（https://developers.google.com/search/docs/appearance/core-web-vitals 、参照 2026-11-29）
  - LCP: "strive to have LCP occur within the first 2.5 seconds of the page starting to load."
  - INP: "strive to have an INP of less than 200 milliseconds."
  - CLS: "strive to have a CLS score of less than 0.1."
  - "This, along with other page experience aspects, aligns with what our core ranking systems seek to reward."

### 6.2 alt の規則

1. 写真の alt は CMS の欄（例: `photos[].imageAlt`）から。お客様が書いた「写っているもの」の説明。
2. 欄が空のとき: **事実の欄から機械的に組む**（例: `{vehicle} {service} {施工前|施工後}`。`role` が `other` なら付けない）。地名・店名・「おすすめ」などを足さない。
3. 飾りの画像（模様・区切り）は `alt=""`。
4. 同じ頁で全写真が同じ alt にならないよう、`role` と順番で区別（例: 「施工後 2 枚目」）。それでも全く同じなら構築で警告。
5. alt にキーワードを並べない（公式の詰め込みの注意）。CMS の欄の注意書き（hint）にも「写っているものを短く」と書く。

### 6.3 ファイル名・URL

1. 構築で公開用の画像を `/{種別}/{項目の slug}-{連番}.webp` のように、**短く・中身が分かる・変わらない**名前で出す（例: `/works/wagon-glass-coating-1.webp`）。slug は ASCII（ローマ字か英語の作業名）。お客様の元のファイル名（`IMG_1234.HEIC`）は公開 URL に使わない。
2. 拡張子と実際の形式を一致させる（Sveltia の変換で WebP になる前提。既存の試行記録どおり）。
3. 同じ画像は常に同じ URL（クエリ文字列でのキャッシュ破りを毎回変えない。内容が変わったときだけ名前を変える）。
4. 試行・テストの画像は公開の出力に含めない（構築の許可一覧で `visible: true` の項目が参照する画像だけを出す）。

### 6.4 寸法・形式・遅延読み込み

1. すべての `<img>` に `width`・`height`（CLS 対策）。
2. `srcset`・`sizes` で 2〜3 段の幅（例: 480・960・1600px）を構築で作る。`src` は必ず入れる。
3. **最初の画面に入る画像（hero・一覧の先頭）は `loading="lazy"` にしない**。LCP の画像は `fetchpriority="high"` を検討。それ以外は `loading="lazy"`（ブラウザ標準。スクロール操作で読み込ませる自作の JS は使わない）。
4. CSS の背景画像に中身の写真を置かない（索引されない）。
5. 公開の出力から Exif・位置情報を除く（既存の方針どおり）。

### 6.5 画像 sitemap（任意）

- 公式: "You can create a separate image sitemap or add image sitemap tags to your existing sitemap; either approach is equally fine for Google."（https://developers.google.com/search/docs/crawling-indexing/sitemaps/image-sitemaps 、参照 2026-11-29）。`<image:image>` と `<image:loc>` が必須、`caption`・`title` 等は**廃止**。
- 標準: 頁の HTML に `<img>` があれば通常は不要。施工実績の写真が多い業種で、写真が検索の入口になりうる場合に、既存の sitemap に `<image:loc>` を足す（構築の設定で on/off）。

### 6.6 速度の予算（静的構築の目安）

Google の数値は §6.1 の 3 つ（LCP 2.5 秒以内・INP 200 ミリ秒未満〔Search Central の表現「less than 200 milliseconds」。web.dev は「200 milliseconds or less」〕・CLS 0.1 未満）。以下は **Second Root の社内の予算**（Google の基準ではない）:

| 項目 | 予算 |
|---|---|
| HTML（1 頁、圧縮前） | 100KB 以下 |
| CSS（合計） | 50KB 以下、外部の CSS フレームワークを読まない |
| JS | 0 を基本（問い合わせの補助など必要最小限、合計 20KB 以下） |
| 最初の画面の画像 | LCP 画像 1 枚 200KB 以下（SP 幅の版） |
| 1 頁の画像の合計（最初の読み込み） | 500KB 以下 |
| Web フォント | 既存のデザインの規則（B 方式・実装レーンの書体の許可一覧）に従う。検索対策を理由に緩めも強めもしない |
| 外部への通信 | 店のサイトの頁から第三者のスクリプトを読まない（計測は §9.4・§10.2） |

- 公開前に Lighthouse（ローカル、mobile）で LCP・CLS を見る。実際の利用者の値は Search Console の Core Web Vitals レポート（訪問が少ない店ではデータが出ないことがある。**未確認**: 閾値の公式の記載は見ていない）。

---

## 7. Search Console をお客様の名義で

### 7.1 根拠（引用）

- プロパティの追加（https://support.google.com/webmasters/answer/34592 、参照 2026-11-29）
  - "A Domain property requires you to verify ownership using DNS record verification, unless the property is on a Google product such as Blogger or Google Sites."
  - ドメイン: "A domain-level property that Includes all subdomains (m, www, and so on) and multiple protocols (http, https, ftp)."
  - URL プレフィックス: "Includes only URLs with the specified prefix, including the protocol (http/https)."
- 所有権の確認（https://support.google.com/webmasters/answer/9008080 、参照 2026-11-29）
  - 方法: HTML ファイル、HTML タグ、Google アナリティクス、Google タグ マネージャー、Google サイト／Blogger、ドメイン名プロバイダ（DNS）。HTML ファイル・タグ等は "Can be used for URL-prefix properties, but not Domain properties."
  - "Verification lasts as long as Search Console can confirm the presence and validity of your verification token."
  - "Removing this verification file from your site will cause you to lose verification for the site."
  - "Important: To stay verified, don't remove the DNS record from your provider, even after verification succeeds."
- 所有者・ユーザー・権限（https://support.google.com/webmasters/answer/7687615 、参照 2026-11-29）
  - "A property must have at least one verified owner, or no users will have access to the property."
  - 確認済み所有者: "To add or remove a verified owner, you must add or remove a token on the site."
  - 委任された所有者: "Someone granted ownership status by a verified owner without the use of a verification token (such as an HTML file or tag)."
  - "Full user: Has view rights to all data and can take some actions." / "Restricted user: Has simple view rights on most data."
  - "As long as a user's verification token remains for a property, a deleted owner can re-verify ownership of the property."
  - "If an owner used several verification methods, you should remove all tokens for that person."
  - "you can remove a verified owner, but not downgrade their access level."

### 7.2 プロパティの種類と確認の方法

| サイトの住所 | プロパティ | 確認の方法 | 理由 |
|---|---|---|---|
| `https://{project}.pages.dev`（独自ドメインなし） | **URL プレフィックス** `https://{project}.pages.dev/` | **HTML タグ**（構築で `<head>` に `<meta name="google-site-verification" ...>`）または **HTML ファイル**（静的な出力の root に置く） | `pages.dev` の DNS はお客様も Second Root も持たないので、ドメイン プロパティ（DNS 必須）は使えない |
| 独自ドメイン（お客様名義で登録、DNS をお客様が持つ） | **ドメイン プロパティ**（推奨） | **DNS の TXT レコード**（お客様の DNS に追加。Cloudflare の DNS ならお客様のアカウントで） | www の有無・http/https をまとめて見られる。トークンがサイトの構築に依存しない |
| 独自ドメインだが DNS をお客様が触れない | URL プレフィックス（`https://` の正規ホスト） | HTML タグ・ファイル | — |

- 確認用のタグ・ファイルは**消すと確認が外れる**ので、構築の設定（例: `content/site.json` の `searchConsoleVerification`、または構築の設定ファイル）に保存し、デザインの作り直しでも残るようにする。値はお客様の Search Console が出したもの。
- `pages.dev` から独自ドメインへ移るときは、独自ドメインのプロパティを新しく作り、sitemap を送り直す（サイトの移転のツールの対象かは**未確認**）。

### 7.3 役割（所有者・ユーザー）

| 人 | 役割 | 方法 |
|---|---|---|
| お客様（店の Google アカウント） | **確認済み所有者**（必ず 1 人以上） | お客様本人がプロパティを作り、確認する（DNS かタグ）。タグの場合、お客様が出したタグを Second Root が構築に入れる |
| Second Root（作業用の Google アカウント） | 制作中は**委任された所有者**か**フル ユーザー**。保守契約が無ければ引き渡し時に**削除** | お客様が「ユーザーと権限」から追加する。**Second Root が自分のトークンで確認済み所有者にならない**（確認済み所有者は降格できず、トークンが残る限り再確認できるため） |

- 例外: お客様がその場で操作できず、Second Root が先に確認するしかない場合（**非推奨**）。その場合は、①お客様を確認済み所有者として追加（お客様の確認が必要）→ ②Second Root のトークン（タグ・ファイル・DNS）をすべて外す → ③Second Root を所有者から削除、を引き渡しの手順に入れ、完了を記録する。

### 7.4 引き渡しで Second Root が所有を残さない手順

1. 引き渡し前に、お客様が確認済み所有者であることを「ユーザーと権限」で確認（画面をお客様と一緒に見る。Second Root がお客様のアカウントにサインインしない）。
2. Second Root の確認用トークンがサイト・DNS に残っていないことを確認（構築の設定の値が**お客様のトークンだけ**であること）。
3. 保守契約なし: お客様が Second Root を削除。保守契約あり: **制限付きユーザーかフル ユーザー**に下げる（委任の所有者は不要）。
4. 引き渡し書に「Search Console の所有者はお客様の Google アカウント。Second Root は（なし／制限付きユーザー）」と書く。

---

## 8. Google ビジネスプロフィール（GBP）との連携

### 8.1 根拠（引用）

- ビジネス情報のガイドライン（https://support.google.com/business/answer/3038177 、参照 2026-11-29）
  - "If you're a service-area business, you should hide your business address from customers."
  - "Your name should reflect your business's real-world name, as used consistently on your storefront, website, stationery, and as known to customers."
  - "Including unnecessary information in your business name isn't permitted, and could result in the suspension of your Business Profile."（例に "Service or product information"・"Marketing taglines"）
  - "Provide a phone number that connects to your individual business location, or provide a website that represents your individual business location."
- 対象と所有のガイドライン（https://support.google.com/business/answer/13763036 、参照 2026-11-29）
  - "To qualify for a Business Profile, a business must make in-person contact with customers during its stated hours."
  - 対象外: "Brands, organizations, artists, and other online-only businesses."
- 確認（https://support.google.com/business/answer/7107242 、参照 2026-11-29）
  - "Important: Verification methods are automatically determined by Google and can't be changed."
  - "The verification options available to you depend on your business type, public info, region, or business hours."
- 写真（https://support.google.com/business/answer/6103862 、参照 2026-11-29）
  - "Important: Your photos and videos show up on Google only after you verify your Business Profile."
  - "Format: JPG or PNG." / "Size: Between 10 KB and 5 MB."
- 投稿（https://support.google.com/business/answer/7342169 、参照 2026-11-29）
  - "You can post updates on your Business Profile to share announcements, offers, updates, and event details directly with your customers on Search and Maps."
  - "Tip: Posts older than 6 months are archived unless a date range is set."

### 8.2 規則

1. **対象の判断**: 営業時間中にお客様と対面する店（来店型・出張型）だけ。オンラインだけの事業は対象外。
2. **出張型（service-area business）**: 自宅などで営業する場合は GBP の住所を隠す。サイトでも**住所を公開するかはお客様の判断**に合わせる（GBP で隠してサイトで出すと不一致。§5.3 の LocalBusiness の扱いと連動）。
   - **店舗を持ち、出張もする場合（hybrid service-area business）**: Google のガイドラインは、整備工場を持ちお客様の所でも作業する自動車整備の店を例に、店舗の住所を表示したうえでサービス提供地域も設定できるとする（https://support.google.com/business/answer/3038177 、2026-11-29）。工場・作業場を持つ自動車施工店はこちらに当たりうるので、住所を隠すと決めつけない。
3. **店名・住所・電話（NAP）の一致**: サイトの `shop.name`・`shop.address`・`shop.phone` を GBP と**同じ表記**にする。GBP の店名にキーワード（「○○市のコーティング専門店」等）を足さない（停止の対象）。サイトの title で業種・地域を書くのは title の話で、店名の欄は実名だけ。
4. **ウェブサイトの欄**: GBP のウェブサイトに正規ホストのトップ（独自ドメインがあればそれ）を入れる。
5. **写真**: GBP は JPG・PNG（10KB〜5MB）。CMS の保存は WebP なので、GBP には**お客様のスマホの元の写真**を直接上げてもらう（サイトの WebP を渡さない）。
6. **営業時間・臨時休業**: サイトと GBP の両方を更新する必要がある（自動の連携は作らない。GBP の API はアカウントが要り、この標準の範囲外）。CMS の「臨時休業」の欄の注意書きに「Google のビジネスプロフィールも同じく更新してください」と書く。

### 8.3 役割の分担

| お客様がすること | Second Root がすること |
|---|---|
| GBP の作成・確認（確認の方法は Google が決める）・オーナーであり続けること | 対象かどうか・出張型かどうかの確認を手伝う（説明だけ） |
| 店名・住所・電話・営業時間・写真・投稿の更新 | サイトの NAP を GBP と同じ表記にする。不一致の点検表を渡す |
| 口コミへの返信 | 口コミを書かない・書かせない・サイトに星の構造化データを付けない |
| GBP のウェブサイトの欄にサイトの URL を入れる | 正規 URL を伝える |

- Second Root は GBP のオーナーにならない。GBP は原則として顧客自身が管理し、Second Root は初期設定の支援までを基本とする。継続的な管理は別の契約とする（決定済み、§14-5）。

---

## 9. 問い合わせの導線

### 9.1 規則

1. **CTA の位置**: 各頁の最初の画面の中（またはヘッダ）に 1 つ、本文の終わりに 1 つ。SP では画面下に固定の「電話」「問い合わせ」帯を置いてよい（本文を隠さない高さ。CLS を起こさない）。全画面を覆う広告的な表示はしない。
2. **電話**: `<a href="tel:+81XXXXXXXXXX">03-XXXX-XXXX</a>`（`href` は国番号つき・記号なし、表示はお客様の表記）。電話を受けられる時間を近くに書く（`shop.hours` から）。
3. **問い合わせの標準は電話・メール・LINE への導線**（決定済み、§14-3）。無料で安全なフォームは今後の標準機能の候補として研究中（顧客の名義で独立して運用できる構成を優先）。現時点の扱い:
   - (a) `mailto:` リンク（件名を入れた形）＋電話。サーバも費用も不要。迷惑メールのため表示は文字を分けるなどの工夫は任意。
   - (b) お客様が既に使っている無料の連絡手段（LINE 公式アカウント等）へのリンク。第三者のスクリプトを埋め込まず**リンクだけ**。
   - (c) **研究中の候補（標準ではない）**: Cloudflare Pages Functions で受けてメールを送るフォーム（Cloudflare の無料枠の範囲・メール送信の方法は**未確認**。採るなら個別の設計と承認が要る。既存のアプリの `/api/contact`（Resend）は Second Root の営業サイト用で、店のサイトには流用しない）。
   - 外部のフォームのサービスを埋め込む場合は、個人情報の扱い（§12）と CSP（`form-action`）の変更が要るので個別承認。
4. **thanks 頁**は `noindex`、sitemap に入れない。

### 9.2 クリックの測り方（cookie を使わない）

- 第一の方法: **頁と導線の URL を分ける**（例: 問い合わせ頁 `/contact/` を作り、CTA はそこへ）。Cloudflare Web Analytics（§10.2）の頁ごとの閲覧数で、問い合わせ頁への到達を数える。
- `tel:` のクリックは頁の移動が無いので、閲覧数では数えられない。標準では**数えない**。必要なら、お客様に「電話の件数」を月ごとに手で記録してもらう（最も確かな成果の数）。JS で `tel:` のクリックを外部へ送る仕組みは、第三者への送信と CSP の変更になるので標準外。
- Google アナリティクスなど cookie を使う計測は標準では入れない（同意の表示が要りうる・頁が重くなる）。お客様の明示の希望がある場合だけ個別に。

---

## 10. 公開後の成果の測り方

### 10.1 Search Console（主）

- 公式の定義（https://support.google.com/webmasters/answer/7576553 、参照 2026-11-29）
  - "Clicks: The number of times a user clicked your site from Google Search results."
  - "Impressions: How many times your site appeared in Search results."
  - "CTR (click-through rate): The click count divided by the impression count."
  - "Average position: The average position of the topmost result from your site."
  - "The default view of the report shows click and impression data for your site in Google Search results for the past three months."
- 保存期間: Search Console の公式ブログ（2018-01-08）"Search Performance: with 16 months of data!" / "With the new report, you'll have 16 months of data, to make analyzing longer-term trends easier..."（https://developers.google.com/search/blog/2018/01/introducing-new-search-console 、参照 2026-11-29）。**現行のヘルプ頁で 16 か月の記載は確認していない**（一次情報は 2018 年のブログのみ）。前年同月の比較のため、月の報告の数字は Second Root 側でも残す。
- 公式は小さな事業者について "...or run a small business and don't have much time to put into your website, you might not need to use Search Console at all." とも書き、簡易の「インサイト」レポートを案内している（https://support.google.com/webmasters/answer/9128669 、参照 2026-11-29）。お客様に毎日の確認は求めず、月 1 回の報告で十分とする（「月 1 回」は社内の運用で、公式の推奨ではない）。

### 10.2 任意の計測: Cloudflare Web Analytics

- 公式（参照 2026-11-29）
  - https://www.cloudflare.com/web-analytics/ : "Privacy-first, lightweight, accurate web analytics—for free" / "Cloudflare Web Analytics does not use any client-side state, such as cookies or localStorage, to collect usage metrics." / "We also don’t “fingerprint” individuals via their IP address, User Agent string, or any other data..."
  - https://developers.cloudflare.com/web-analytics/about/ : "Cloudflare Web Analytics provides free, privacy-first analytics for your website without changing your DNS or using Cloudflare’s proxy." / "Cloudflare Web Analytics does not collect or use your visitors’ personal data."（Cloudflare のアカウントと頁の JavaScript の断片が要る）
  - https://developers.cloudflare.com/pages/how-to/web-analytics/ : "Cloudflare Pages offers a one-click setup for Web Analytics:" / "Cloudflare will automatically add the JavaScript snippet to your Pages site on the next deployment." / "For Cloudflare to automatically add the JavaScript snippet, your pages need to have valid HTML."
- 技術の判断: **無料・cookie なし・個人データを集めない**と公式が明記しているので、店のサイトの任意の計測として採用できる。
- **入れ方（2026-11-29 更新、実装に合わせた）**: Pages の「Metrics → Enable」（ワンクリック）は**使わない**。実装（`experiments/pages-cms/analytics.ts`、PR #410）は、`site.config.json` の `analytics.cloudflare` に site token と `consent: true` がある場合だけ、構築が Cloudflare の手動の beacon の断片を全頁に入れる。`consent` が無ければ構築が止まり（`ANALYTICS_CONSENT_MISSING`）、架空の店では入れられない（`ANALYTICS_FICTIONAL_SITE`）。ワンクリックを有効にすると、Cloudflare が断片を自動で入れるので、この同意と架空の店の検査を通らずに計測が始まり、手動の断片と重なって**二重に数える**おそれがある。
- プライバシーの説明の文（IP アドレスは最寄りのデータセンターで破棄され保存されない、データは閲覧者の国・地域とは別の場所で処理されうる）の出典は Cloudflare の RUM beacon の頁（Speed の Observatory の文書） https://developers.cloudflare.com/speed/observatory/rum-beacon/ （`analytics.ts` の `ANALYTICS_PRIVACY_NOTE_JA` の注記が挙げる出典、参照 2026-11-29）。ほかの文は上の 3 頁と https://developers.cloudflare.com/web-analytics/data-metrics/data-origin-and-collection/ ・ https://developers.cloudflare.com/web-analytics/faq/ 。
- 注意: ①断片は `static.cloudflareinsights.com` などへの通信を足すので、CSP（`script-src`・`connect-src`）の許可が要る（2026-11-29 更新: 手動の断片は `https://static.cloudflareinsights.com/beacon.min.js` を読み、`https://cloudflareinsights.com/cdn-cgi/rum` へ送る。CSP の項目は `analytics.ts` の `ANALYTICS_CSP`。実環境での確認はまだ）。既存の「店の頁から第三者へ通信しない」検査との調整が要る。②Pages のプロジェクトを持つ Cloudflare アカウント（お客様名義か Second Root か）の画面でしか数字が見えない。名義は引き渡しの設計と合わせる。
- 標準の位置づけ: 使う場合も、**計測のスクリプトは Cloudflare の 1 つだけ**。他の計測は入れない。標準として採る（決定済み、§14-4）。通信先・CSP・プライバシーへの影響を確かめ、**顧客の同意の後に**有効にする。

### 10.3 月 1 回のお客様向けの報告（1 枚）

| 欄 | 中身 | 出どころ |
|---|---|---|
| 1. 検索での表示回数・クリック数 | 今月・先月・前年同月（ある場合） | Search Console |
| 2. よく表示された検索語句 上位 10 | 語句・表示回数・クリック | Search Console のクエリ |
| 3. よく見られた頁 上位 5 | 頁・クリック | Search Console の頁 |
| 4. 問い合わせ頁への到達（任意） | 閲覧数 | Cloudflare Web Analytics（使う場合） |
| 5. 電話・問い合わせの件数（任意） | お客様の記録 | お客様 |
| 6. 今月の更新 | 追加した施工実績・お知らせの数 | git の記録 |
| 7. 次の一手（1〜3 個） | 例: 「検索で出ている『車内清掃』の説明頁に、実際の工程の写真を足しませんか」 | 担当者 |

- 書き方: 順位の上下を成果として強調しない（平均掲載順位は変動が大きい）。数が少ない月は「データが少なく比較できません」と書く。
- 作り方: お客様が Second Root をユーザーに入れている場合は Second Root が作る。入れていない場合は、お客様が画面を見ながら埋められる記入用の 1 枚を渡す。Search Console の API を使った自動化は将来の課題（アカウントの権限が要る）。

---

## 11. CMS と連動する施工実績・一覧の頁の検索対策

### 11.1 品質の門（索引させる条件）

施工実績（他業種ではメニュー・事例・作品）の**個別頁**は、次をすべて満たすときだけ作り、`index` と sitemap に入れる。満たさないときは**個別頁を作らず一覧の中だけに出す**（標準）か、作る場合は `noindex` かつ sitemap から外す。

| 条件 | 例（車の手入れ店の `works`） |
|---|---|
| `visible: true` | 公開するにチェック |
| 固有の作業の事実がある | `vehicle`・`service` が空でない |
| 固有の説明文がある | `description` が空でなく、**同じ店の他の項目と同一でない**（構築で比較） |
| 実際の写真が 1 枚以上 | `photos` が 1 枚以上で、画像ファイルが存在 |
| 写真に説明がある | 少なくとも 1 枚の `imageAlt` が空でない（または §6.2 の組み立てが可能） |

- **説明文は空白を除いて 30 字以上**（実装: `experiments/pages-cms/seo.ts` の `WORK_INDEX_RULES.minDescriptionChars: 30`）。これは **Second Root の社内の規則で、Google の基準ではない**（Google は文字数を求めていない。§1.1）。理由: 説明が無いと個別頁は一覧の札（車種・施工種別・写真）の繰り返しになるので、「その頁にしか無い事実」が少なくとも 1 文あることの目安として小さな下限を置く。文字数の目標として水増しを求めるものではない（§1.3）。30 字未満の項目も頁は表示され、`noindex` で sitemap から外れるだけ（`description_short`）。（2026-11-29 更新: 前の版の「文字数の下限は設けない」を実装に合わせた）
- 門を通らない項目も、**一覧の頁には出してよい**（一覧の頁の中身として価値がある）。
- 門の判定は構築で行い、結果（index / 一覧のみ）を構築の記録に出す。CMS の注意書きに「説明文を書くと、この実績が単独の頁として検索に出る対象になります」と書き、お客様に理由が分かるようにする。

### 11.2 一覧の頁

- 一覧は常に index。項目が増えたら頁を分ける場合は `/works/`・`/works/page/2/` のように**それぞれ自己参照の canonical**（1 頁目への canonical にしない。公式の扱いは**未確認**: ページ送りの頁はこの調査で読んでいない）。
- 一覧の並びは `displayOrder` に従う。

### 11.3 削除・非公開にしたとき

- 公式（https://developers.google.com/search/docs/crawling-indexing/http-network-errors 、参照 2026-11-29）
  - "All 4xx errors, except 429, are treated the same"
  - "the indexing pipeline removes the URL from the index if it was previously indexed."
  - "If the content suggests an error for Google Search, an empty page or an error message, Search Console will show a soft 404 error."
- 規則:
  1. `visible: false` にした・削除した項目の頁は**出力しない** → Cloudflare Pages は存在しない path に 404 を返す（静的サイトで `404.html` を置いたときの挙動の詳細は §13 を参照）。
  2. 404 と 410 は Google では同じ扱い。**標準は 404**（静的構築で自然に出る）。
  3. 「この実績は非公開です」という 200 の頁を残さない（soft 404 になる）。
  4. sitemap は構築ごとに作り直すので自動で消える。
  5. 同じ中身が別の URL へ移った場合だけ 301（`_redirects`）。消えた頁を無関係なトップへ一律 301 にしない（公式は soft 404 として扱いうる。**未確認**: この点の公式の文は本調査で引用していない）。
  6. `/admin/` の Sveltia で消した写真が他の頁から参照されていないかは構築で検査（壊れた画像を出さない）。

### 11.4 禁止のパターン

- 地名・車種・作業名を差し替えただけの頁を CMS の項目として量産すること（お客様が自分で作っても同じ。CMS の注意書きと、構築での「説明文の重複」検査で止める）。
- 架空の事例（実際に作業していない車・ストック写真・他店の写真）。
- 架空のお客様の声・星評価。お客様の声を載せる場合は、**本人の同意があり実在する声**だけを、構造化データなしの本文として。
- 公開日の書き換えだけで「新しく見せる」こと。
- AI で説明文を量産して、実際の作業と無関係な一般論を並べること（お客様の下書きの手伝いとして AI を使う場合も、事実はお客様が確認する）。

### 11.5 他業種への一般化

| 業種 | collection | 門の「固有の事実」 | 写真 |
|---|---|---|---|
| 車の手入れ・修理 | `works`（施工実績） | 車種・作業・説明 | 施工前後 |
| パン・飲食 | `menu`（品） | 品名・説明・（任意）価格 | 実物の写真 |
| 美容・治療院 | `cases`（施術例）※同意と法規の確認が必要 | 施術・説明 | 本人の同意のある写真だけ |
| 工務店 | `projects`（施工例） | 工事の種類・地域（市区町村まで）・説明 | 施工前後 |
| 共通 | — | `visible`・固有の説明・写真 1 枚以上・alt | — |

- CMS の項目の型（欄の名前）は業種ごとに変わるが、**門の判定・sitemap・canonical・404 の扱いは共通の構築部品**にする（業種ごとの設定は「どの欄が固有の事実か」の対応表だけ）。

---

## 12. 危険と、お客様に約束しないこと

### 12.1 約束しない（営業の主張）

- **順位・表示回数・訪問数・問い合わせ数の保証**、期日の約束（「3 か月で 1 位」など）。根拠: Google は検索の順位の仕組みを外部に約束しておらず、sitemap の送信も "merely a hint"、`lastmod` も条件つきで使うだけ（§4.1）。構造化データも rich result の表示を保証しない（必須の項目を満たしても対象になるだけ。"Items that are missing required properties are not eligible for rich results." は逆の条件）。
- 「Google に登録します」「Google と提携」など、Google との関係を誤解させる言い方。
- GBP の確認の方法・期間（Google が自動で決める）。
- Core Web Vitals を満たせば上位、という因果。

### 12.2 言ってよいこと（技術の事実）

- 「Google の公開の指針（検索セントラル）に沿って作ります」と、具体の項目（§0 の表）。
- 「Search Console をお客様の名義で設定し、検索での表示回数やクリック数を見られるようにします」。
- 「更新した内容が自動で sitemap などに反映される仕組みにしています」。
- 「成果は検索の状況や競合によって変わり、保証はできません。月ごとの数字でご一緒に確認します」。

### 12.3 危険

| 危険 | 対策 |
|---|---|
| 本番に noindex が残る／デモに noindex が無い | `SITE_MODE` と構築の検査（§4.4） |
| お客様の更新で薄い頁が増える | 品質の門（§11.1） |
| お客様が地名羅列・誇大な表現を書く | CMS の注意書き・構築の警告。最終判断はお客様だが、Second Root は書かない |
| NAP の不一致（移転・電話の変更） | CMS の欄と GBP の更新の案内、月の報告で点検 |
| Second Root のアカウントに所有が残る | §7.4 の手順と引き渡し書 |
| 写真の権利・写っている人や車のナンバー | 既存の写真の方針（権利・位置情報）に従う。検索対策で緩めない |
| 誤った構造化データ（手動による対策） | テンプレートだけが作る・本文との一致の検査。なお公式は構造化データの手動の対策は "doesn't affect how the page ranks in Google web search" とし、rich result の対象外になる |
| `*.pages.dev` と独自ドメインの重複 | 301 と canonical（§3.4） |

---

## 13. 確認できなかった事項（未確認）と追加の確認

| 事項 | 状態 |
|---|---|
| Cloudflare Web Analytics の費用・cookie の有無・Pages での有効化 | 確認済み（§10.2）。断片の通信先と CSP の項目は `analytics.ts` に記載（2026-11-29）。実環境での確認は**未確認**。ワンクリックは使わない（§10.2） |
| Google トレンドの数値の意味（公式ヘルプ） | 確認済み（§2.2） |
| Search Console のデータ保存期間（16 か月） | 2018 年の公式ブログでのみ確認（§10.1）。現行ヘルプでは**未確認** |
| Search Console を「月 1 回」見る推奨 | 公式の推奨としては**未確認**（社内の運用として採用） |
| Cloudflare Pages の `_headers`・`_redirects` の書式、`*.pages.dev` から独自ドメインへのリダイレクトの方法、404 の挙動、プレビューの自動 noindex | **未確認**（Cloudflare の文書をこの調査では読んでいない）。実装の前に公式文書で確認する |
| Google の検索候補・関連する検索の公式の説明 | **未確認** |
| リッチリザルト テストの URL と挙動 | **未確認** |
| ページ送りの頁の canonical の公式の扱い | **未確認** |
| `Service` 型の Google の rich result の文書 | **未確認**（無いと考えるが確かめていない） |
| 車の手入れ（ディテイリング）に専用の schema.org 型があるか | **未確認**（`AutoWash`・`AutoBodyShop`・`AutoRepair` は確認済み） |
| 臨時休業を `openingHoursSpecification` の `validFrom`/`validThrough` で表すことの Google の扱い | **未確認**（季節の時間の書き方の応用） |
| Search Console のサイト移転のツールが `pages.dev` → 独自ドメインに使えるか | **未確認** |
| 存在しない URL を一律トップへ 301 することの公式の扱い | **未確認**（本調査で引用していない） |

## 14. オーナーの判断（2026-11-29 決定）

1. **デモサイト**: noindex のヘッダ（`X-Robots-Tag`）と meta robots を使い、robots.txt でクロールを一律に禁止しない（§4.4 の推奨案）。非公開の情報は検索の設定ではなく、別にアクセスの制限で守る。
2. **住所を公開しない店**: LocalBusiness の構造化データは原則として出さない。非公開の住所を HTML にも JSON-LD にも含めない。ほかの適切な構造化データ（パンくずなど）は検討してよい。
3. **問い合わせ**: 電話・メール・LINE への導線を標準とする。無料で安全な問い合わせフォームは、今後の標準機能の候補として研究する（顧客の名義で独立して運用できる構成を優先）。
4. **アクセス解析**: Cloudflare Web Analytics を標準として採る方針。通信先・CSP・プライバシーへの影響を確かめ、**顧客の同意の後に**有効にする。Google Search Console も顧客の名義で入れる方針を保つ。
5. **Google ビジネスプロフィール**: 原則として顧客自身が管理する。Second Root は初期設定の支援までを基本とし、継続的な管理は別の契約とする。

### 14.1 事業の方針（2026-11-29 オーナー）

- 買い切りの制作料金に、毎月の SEO 分析・成果の報告・検索順位の改善・GBP の更新などの継続の業務は含めない。
- 顧客が自分で更新・管理・計測できる仕組みを納品することを基本とする。§11 の月次の報告の型は、顧客が自分で読むためのもの。
- SEO のためにデザインの質を落とさない。検索順位だけを目的とした低品質の頁を量産しない（§2）。

## 15. 実装への落とし方（次の作業の候補）

- 構築の部品: `head`（title・description・canonical・og・robots）、`sitemap.xml`、`robots.txt`、JSON-LD（店・パンくず・作業）、品質の門、画像の出力（名前・寸法・srcset・lazy）、`SITE_MODE` の検査、title/description の重複の検査、構造化データと本文の一致の検査。
- CMS の設定: 注意書き（alt・説明文・臨時休業と GBP）、住所の構造化した欄、`searchConsoleVerification` の保存場所。
- 引き渡し書の追記: Search Console・GBP の名義と役割。
- いずれも別のタスクとして起票し、この文書を仕様の根拠にする。この文書は実装・本番の変更を含まない。
