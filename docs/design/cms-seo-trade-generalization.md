# CMS・SEO 機能の業種への一般化（設計）

- 位置づけ: Issue #380（DEV-380）の続き。`experiments/pages-cms` で自動車施工店（SORAIRO、`AUTO_SITE`）に入れた機能を、パン屋・飲食店・美容室・工務店へ広げるときの**共通にするもの／業種の形（profile）で切り替えるもの／業種に固有のまま残すもの**を分け、最小の段階的な計画を示す。
- 種類: 設計のみ。この文書ではコード・設定・試験データ・本番／試行のリポジトリとサイトを何も変えない。
- 読んだもの（origin/develop、2ac3183d 時点）: `experiments/pages-cms/` の `shop-site.ts`・`content-model.ts`・`seo.ts`・`seo-check.ts`・`csp.ts`・`inquiry.ts`・`analytics.ts`・`price-display.ts`・`uuid.ts`・`migrate-ids.ts`・`pages-config.ts`・`sveltia-config.ts`・`build.ts`・`photos.ts`・`export-delivery.ts`・`delivery-template/`・`auto-site.ts`・`bakery-site.ts`・`cafe-site.ts`・`fixtures.ts`、`tests/unit/experiments/pages-cms.test.ts`、`docs/design/seo-standard.md`、`docs/design/cms-live-trial-results.md`。
- 原則: **全部を共通にしない。** 共通にするのは「店の事実を作らない」「検索に出す頁を品質の門で選ぶ」「余計な通信を許さない」という仕組みであり、欄の名前・頁の種類・文言・構造化データの型は業種ごとに違ってよい（`shop-site.ts` の「データだけを共有し、構成・CSS・文言は店ごと」の方針をそのまま守る）。
- 他の文書との関係（2026-11-30 追記）: 業種ごとの**頁の種類と collection の正本**は、別の調査の線である「業種ごとのサイトの情報構造の調査」（`docs/design/info-structure-research/`、作業中の branch は `feature/info-structure-research`）とする。この文書の §1・§4.1 の業種の表は、CMS・SEO の仕組みが耐えるかを確かめるための**仮の例**であり、調査の結果が出たらそちらに合わせて直す。ヒアリング → 制作仕様 → CMS の設定とのつながりは §9、段階 1 の進み具合は §6.0。

## 0. 要点

1. **すでに業種を問わないもの**: 問い合わせ導線（`inquiry.ts`）、Web Analytics の同意付き opt-in（`analytics.ts`）、店舗頁の CSP（`csp.ts`）、robots／sitemap／`_headers`／noindex の規則と公開前検査の大半（`seo.ts`・`seo-check.ts` の頁に依らない部分）、住所の非公開スイッチ、写真の検査と出所の区分（`photos.ts`・`provenance.ts`）、総額表示の検査（`price-display.ts`）、UUID の id（`uuid.ts`）、CMS 設定の一元生成（`pages-config.ts`・`sveltia-config.ts`）。
2. **自動車施工店に固有なもの**: `Work` の欄（車種・施工種別・施工前／後）、`SiteSeo` の形（個別頁が「施工実績」しか無い、`services` の語で施工種別を照合、`renderWork`）、`AutomotiveBusiness`、パンくずの「施工実績」、`seo-check.ts` の文言の一部、`lastmod.mjs` と `migrate-ids` の対象（works・news だけ）。
3. **業種の形（trade profile）で決めるもの**: どの collection を持つか、どの collection の項目が個別頁を持つか、その頁の品質の門・title・description・代替文の作り方、構造化データの型（`Bakery`・`Restaurant`・`HairSalon`・`GeneralContractor` 等）、問い合わせの文言、住所スイッチの既定。
4. **価格と構造化データ**: 価格は今と同じく**店が書いた文字列をそのまま表示**し、構造化データに `Offer`（`price`・`priceCurrency`）を**出さない**。`aggregateRating`・`review`・`starRating` も出さない。`priceRange`・`servesCuisine`・`acceptsReservations` は、事実表で確かめた値を頁にも見える形で出す場合に限る。
5. **段階**: 第 1 段 = パン屋を SEO・CSP・問い合わせに opt-in（id の UUID 化とカテゴリ参照の移行、`imageKind` の選択肢の不一致の解消、品目の個別頁と門）。第 2 段 = 美容室・工務店は**試験用の fixture と profile だけ**（頁のデザインは作らない）。第 3 段 = 飲食店（営業時間の複数区間など、共有モデルに手を入れる部分）。パン屋・カフェの固定出力（sha256）は、意図して変える箇所を「戻す変換」で示して記録し直す。

## 1. 業種ごとに必要なもの（要件の整理）

| 業種 | 主な内容 | 個別頁の候補 | 店舗の形 | 写真 |
|---|---|---|---|---|
| 自動車施工（現行） | 施工実績（車種・施工種別・説明・写真 1〜4、施工前／後） | 施工実績 1 件 | 来店型（住所非公開も可） | 店の実物のみ（B・C）。生成画像は拒否 |
| パン屋 | 品目（名前・価格・説明・写真・アレルゲン・日持ち）、分類、お知らせ、営業時間 | 品目（中身が十分なものだけ） | 来店型 | 生成の「イメージ」素材がありうる（A） |
| 飲食店 | メニュー（季節の品を含む）、分類、営業時間（昼・夜の 2 区間、L.O.） | 原則なし（メニューは一覧で足りる）。季節の品はお知らせで | 来店型、予約 | 料理写真（A がありうる） |
| 美容室 | 施術メニュー（カット・カラー等、価格・所要時間）、スタイル写真 | スタイル 1 件（任意） | 来店型、予約 | 人物の写真（**掲載の同意**が要る） |
| 工務店 | 施工事例（工事の種類・地域・工期・写真、施工前／後）、工事の種類、問い合わせ | 施工事例 1 件 | 出張型が多い（事務所の住所を出さないことも） | 施主の家（**施主の特定につながる情報**を出さない） |

`seo-standard.md` §2.4 の表（飲食・パンは「品ごとの頁は中身が十分な場合だけ」、美容は施術の種類、工務店は工事の種類で地域別頁を作らない）と一致させる。

## 2. 構造化データの型（schema.org・Google の確認、参照 2026-11-30）

| 業種 | 使う型 | 系統 | 根拠 |
|---|---|---|---|
| 自動車施工 | `AutomotiveBusiness`（現行のまま） | LocalBusiness > AutomotiveBusiness。下位型は AutoBodyShop・AutoRepair・AutoWash 等で、ラッピング・PPF に合う下位型は無いので親の型に留める | https://schema.org/AutomotiveBusiness |
| パン屋 | `Bakery` | LocalBusiness > FoodEstablishment > Bakery | https://schema.org/Bakery 、https://schema.org/FoodEstablishment |
| カフェ | `CafeOrCoffeeShop` | LocalBusiness > FoodEstablishment > CafeOrCoffeeShop | https://schema.org/FoodEstablishment （下位型の一覧） |
| 飲食店 | `Restaurant` | LocalBusiness > FoodEstablishment > Restaurant | https://schema.org/Restaurant |
| 美容室 | `HairSalon`（ネイル・エステ等は `BeautySalon`） | LocalBusiness > HealthAndBeautyBusiness > HairSalon / BeautySalon | https://schema.org/HairSalon 、https://schema.org/BeautySalon |
| 工務店 | `GeneralContractor`（総合的に請け負う場合）、または `HomeAndConstructionBusiness`（特定の工事に限らない場合の親の型）。電気・水道・屋根などの専業は `Electrician`・`Plumber`・`RoofingContractor` | LocalBusiness > HomeAndConstructionBusiness > GeneralContractor | https://schema.org/HomeAndConstructionBusiness 、https://schema.org/GeneralContractor |

FoodEstablishment の固有の性質（https://schema.org/FoodEstablishment）:

- `hasMenu`（Menu | Text | URL。古い `menu` を置き換える）、`servesCuisine`（Text）、`acceptsReservations`（Boolean | Text | URL）、`starRating`（業界団体・規格の団体などの公式の格付け）。`openingHoursSpecification` は Place から継承。
- `Menu`・`MenuSection`・`MenuItem` はいずれも pending ではない（https://schema.org/Menu 、https://schema.org/MenuSection 、https://schema.org/MenuItem ）。MenuItem は `offers`・`nutrition`・`suitableForDiet`・`menuAddOn` を持つ。

Google（https://developers.google.com/search/docs/appearance/structured-data/local-business ）:

- 必須は `name`・`address`。推奨に `menu`（"For food establishments, the fully-qualified URL of the menu"）・`servesCuisine`・`priceRange`（100 文字未満）・`openingHoursSpecification`・`telephone`・`url` 等。Google の表にあるのは `hasMenu` ではなく `menu`。`acceptsReservations` は Google の表に無い。
- `aggregateRating`・`review` は「他の地域の店の口コミを集めるサイト」向けに限る。
- 自己の口コミ: 店が自分の口コミを管理している場合、LocalBusiness／Organization の頁は星の表示の対象外（https://developers.google.com/search/docs/appearance/structured-data/review-snippet ）。
- 一般の指針: 見えない内容に印を付けない、誤解を招く内容（偽の口コミ等）に付けない、構造化データは頁の内容を正しく表すこと（https://developers.google.com/search/docs/appearance/structured-data/sd-policies ）。
- 商品の結果（https://developers.google.com/search/docs/appearance/structured-data/product-snippet ）: 1 つの商品を主題にする頁だけが対象で、一覧・分類の頁は対象外。`offers` には `price` が必須、`priceCurrency` は推奨。メニューの品目や施術のリッチリザルトについては記載が無い（Google がメニュー品目用の結果を持たないことは、この頁からの**推論**）。

→ 型名は実在を確かめたものを**コードの許可一覧**（`seo-standard.md` §5.2）に入れ、profile はその中から選ぶだけにする。**今の `SiteSeo.businessType` は自由な文字列で、許可一覧はまだ無い**。段階 1 で閉じた型（union か `Set`）と試験として実装する。

## 3. 部品ごとの判定（共通／profile／固有）

凡例: **共通** = 業種を問わずそのまま使う。**profile** = 仕組みは共通、値や組み合わせを業種の形で選ぶ。**固有** = 業種ごとのコードのまま（無理に共通にしない）。

| 部品 | 共通（すでに業種を問わない） | 自動車施工に固有な部分 | profile で決めるべきこと | 固有のまま残すもの |
|---|---|---|---|---|
| 内容モデル `content-model.ts` | `ShopInfo`（名前固定・住所・電話・メール・LINE・営業時間・臨時休業）、`Announcement`、`MenuItem` の基本（名前・分類・説明・価格の文字列・写真・`imageKind`・表示・売り切れ・並び順）、`Category`、`TRADE_EXTENSIONS` の仕組み、`collections` で無効な collection の内容を拒否する仕組み、id の形 | `Work` の `vehicle`（車種）・`service`（施工種別）、写真の `role` の `before/after`、`worksOf` の並び（車種で比較） | 有効な collection（`menu`・`works`・将来 `styles`）と拡張（`allergens`・`shelfLife`・`sizes`・将来 `duration` 等）。`ShopProfile` は今も `extensions`・`collections`・`addressPrivacy`・`inquiryLinks` を持つので、これを「業種の形」の受け皿にする | 美容室のスタイル、工務店の施工事例は**別の collection**にする（`Work` を「汎用の実績」に変えない。owner の「施工は売り物ではない、違いを汎用モデルで隠さない」判断と同じ理由）。飲食店の 2 区間の営業時間 |
| id・移行 `uuid.ts`・`migrate-ids.ts` | UUIDv5 の決定的な付け替え、冪等、全か無か | 対象が works・news だけ（参照を持たない collection だけ） | 対象の collection の一覧 | — |
| CMS 設定 `pages-config.ts`・`sveltia-config.ts` | 一つの定義から両方を生成、`uuid` の id、`reference`→`relation` | 施工実績の欄の文言（例「架空車 ワゴン 2019年式」） | collection と拡張の組み合わせ（今も profile から生成） | 各 collection の欄の説明文・例文 |
| 写真 `photos.ts`・`provenance.ts`・`photo-prep.mjs`・`exif-scan.ts` | 形式・容量・画素・比率の検査、A/B/C の区分、生成画像の付け替え検出（`CONTENT_GENERATED_AS_SHOP`）、build 時の写真の下ごしらえ | 施工実績は A（生成）を拒否 | collection ごとに A を許すか（実績・事例・スタイルは拒否、品目は許して「イメージ」表示） | 美容室の人物写真の掲載同意、工務店の施主の特定情報（位置情報・表札・ナンバー等）の扱い |
| SEO の頁計画 `seo.ts`・`build.ts planSeo` | indexing の off/on、架空サイトの on 拒否、`headTags`、`checkUnique`、`robotsTxt`、`headersFile`、`sitemapXml`、`jsonLd` のエスケープ、`localBusiness`（住所非公開なら出さない、口コミ・評価・価格・geo を出さない）、title の（2）付け、meta description の衝突の降格 | `SiteSeo` が works 専用（`renderWork`・`services` の語と施工種別の照合・`relatedWorks`）、`workGates`・`workTitles`・`workDescription`・`workAlt`、`breadcrumbs` の「施工実績」、URL `/works/<id>/` | 「個別頁を持つ collection」ごとの仕様（§4）: URL の接頭辞、門、title／description／代替文の作り方、パンくずの名前、構造化データの型 | 頁の描画（`renderWork` 等）と CSS、各業種の title の言い回し |
| 公開前検査 `seo-check.ts` | robots・`_headers`・sitemap・canonical・title／description の重複・内部リンク・`<img>` の属性・JSON-LD の可視性・非公開住所・CSP・問い合わせのリンク | エラー文の「施工実績」、`SEO_LINK_BROKEN_WORK` の `/works/` 固定 | 個別頁の接頭辞の一覧と、文言の中の collection 名 | — |
| CSP `csp.ts` | 既定 `default-src 'none'`・`script-src 'none'`・`style-src 'self'`…、Analytics の 2 ホストだけを足す | — | 地図の埋め込み（`MAPS_EMBED_CSP`）を使うかどうか（来店型の飲食店・美容室で要望が出やすい。今は無効） | 予約サービスの埋め込みは入れない（外部の script・iframe になる）。**リンクだけ**にする |
| 問い合わせ `inquiry.ts` | tel（+81）・mailto（件名付き）・LINE の公式の形、架空サイトは出さない | 文言「電話で相談」「LINE で相談」「メールで相談」 | 文言の組（パン屋「電話でのお問い合わせ」、飲食・美容「電話で予約」等）と並び順 | 外部の予約ページの URL（飲食・美容）は新しい欄と許可一覧が要る（第 3 段以降、別途判断） |
| Analytics `analytics.ts` | 同意付きの opt-in、架空サイトの拒否、プライバシー文 | — | — | — |
| 総額表示 `price-display.ts` | 金額ごとの税込判定、助言のみ | — | 検査する欄の一覧（今は `MenuItem.priceDisplay` と `sizes`。美容室の施術も品目として扱えば対象になる。工務店の事例に費用の欄を足すならそれも対象） | — |
| 住所スイッチ | `publicAddress` を頁と構造化データの唯一の入口にする | — | 既定（来店型は表示、出張型の工務店は CMS にスイッチを出す） | 工務店の「対応地域」（事実表で確かめた 1 か所の列挙。地域別頁は作らない） |
| 納品 `export-delivery.ts`・`delivery-template/` | 頁のコードと検査をそのまま写す、固定の package・lockfile | 既定のサイトが `auto`、fixture の名前、`lastmod.mjs` が `content/works` だけ | `lastmod` を取る collection（個別頁を持つもの） | — |
| Q1 の検査 `q1-check.ts`・`q1-render.ts` | 外部通信なし・文字のはみ出し等 | 施工実績の写真の参照 | 個別頁の一覧を Q1 に渡す | — |

## 4. 個別頁の仕様を profile に持たせる（最小の形）

今の `SiteSeo` を壊さず、「個別頁を持つ collection」を一つずつ足せる形にする。案（型の名前は仮）:

```ts
type DetailPages<T> = {
  collection: "works" | "menu" | "styles" | "cases";
  prefix: string;                      // "/works/" "/items/" …（URL は <prefix><UUID>/、文字列から作らない）
  shown: (c: ShopContent) => T[];      // 表示する項目（非表示は頁なし → 次の build から 404）
  gate: (items: readonly T[]) => Map<string, { thin: boolean; reasons: string[] }>;
  title: (items: readonly T[], shopName: string) => Map<string, string>;
  description: (item: T, shopName: string) => string;
  breadcrumbLabel: string;             // 「施工実績」「商品」…（画面のパンくずと同じ語）
  render: (ctx) => { html: string; css: string };
};
```

- 自動車施工の現行は `works` の `DetailPages` に**中身を動かさずに包むだけ**にする（出力の変化なし、試験で確かめる）。
- `planSeo` の頁ループ・title の重複処理・meta description の降格・sitemap・`checkUnique` は collection に依らないので共通のまま使う。
- 業種の形で選ぶのは「どの collection が個別頁を持つか」だけ。飲食店・カフェは**持たない**（一覧のトップだけを indexable にする）のを既定にする。

### 4.1 品質の門（業種ごと）

いずれも「頁を作らない」ではなく「作るが noindex・sitemap に入れない」（現行の works と同じ）。文字数は目標ではなく、一覧のカードの繰り返しにならない最低限。

| collection | indexable の条件 | 理由 |
|---|---|---|
| works（自動車、現行） | 説明 30 文字以上、他の実績の説明と同じでない、代替文のある写真 1 枚以上 | 現行の `WORK_INDEX_RULES` |
| 品目（パン屋） | 説明 40 文字以上（空白を除く）／他の品目の説明と同じでない／**生成でない写真**（B・C）が 1 枚以上で代替文あり／分類が表示中 | 一覧のカード（名前・価格・写真）だけでは頁の固有の中身にならない。生成の「イメージ」写真だけの頁を検索に出すと実物と違う見た目を示す（Identity Lock）。売り切れは一時的なので門に入れない |
| スタイル（美容室、第 2 段で fixture のみ） | 説明 30 文字以上／重複なし／写真 1 枚以上で代替文あり／**掲載同意の記録あり** | 人物写真。同意の記録はリポジトリの外（B の権利記録と同じ置き場）。C（CMS で店が上げたもの）は同意の確認欄を CMS に出すかを人が決める |
| 施工事例（工務店、第 2 段で fixture のみ） | 説明 30 文字以上／重複なし／写真 1 枚以上で代替文あり／地域の欄が市区町村まで（番地・建物名を含まない） | 施主の特定を防ぐ。地域は文字の形で検査（番地らしい数字の並びを拒否）。写真の位置情報は `photo-prep` で落とす（現行どおり） |

title・description の作り方も同じ考え方: 頁の固有の事実 → 店名（`seo-standard.md` §3.3）。品目なら `{品名}｜{分類名}｜{店名}`、説明は `{品名}。{説明}`（120 字で切る）。施工事例なら `{工事の種類}（{地域}）｜施工事例｜{店名}`。地域や業種の語を**付け足さない**（店が入れた欄だけ）。

## 5. 価格の表示と構造化データの規則（共通）

1. **表示**: 価格は店が書いた文字列をそのまま出す（`MenuItem.priceDisplay` の現行の方針）。計算・税の換算・範囲の補完をしない。
2. **総額表示の検査**: `price-display.ts` の報告を価格の欄すべてに当てる（品目・サイズ別・将来の施術・費用）。助言のみで build は止めない（現行どおり）。
3. **`Offer` を出さない**: `MenuItem.offers`・`Product`・`Service.offers` のいずれも出さない。理由: (a) 自由記述（「時価」「380〜520円」「本体1,000円（税込1,100円）」）から数値の `price` を取り出すことは店の事実の**解釈**になり、税抜を税込と取り違える危険がある、(b) Google の商品の結果は 1 商品の頁が対象で、メニュー品目・施術の結果の記載は無い（§2）。将来出すとしても「店が数値と通貨を別の欄で入れ、頁にも同じ値が見える」場合に限り、別途判断する。
4. **評価・口コミを出さない**: `aggregateRating`・`review`・`starRating` は出さない（自己の口コミは対象外、偽の口コミは禁止。`seo-standard.md` §5.4）。
5. **`priceRange`・`servesCuisine`・`acceptsReservations`**: 事実表で確かめた値を、頁のコード（店が変えられない欄）か店の欄から出し、**同じ文字列が頁に見える**場合だけ。メニューの価格から作らない。
6. **`menu`（Google）／`hasMenu`**: 飲食・パン屋で、トップにメニューの区画があるときだけ `menu` にその URL（`https://…/#menu`）を出す。`Menu`/`MenuSection`/`MenuItem` の入れ子は出さない（第 1 段では利点が小さく、可視性の検査の対象が増える）。
7. **検査で止める**: `seo-check.ts` に「JSON-LD に禁じた鍵（`aggregateRating`・`review`・`starRating`・`offers`・`price`・`geo`）があれば止める」規則を足す（現行の `localBusiness` は出さないが、頁のコードの誤りを公開前に捕まえるため）。

## 6. 段階的な計画

### 6.0 進み具合（2026-11-30 時点）

段階 1 の一部が `feature/dev380-trade-step1`（commit b1b9f39a、**develop には未マージ**）にある。owner の依頼で安全な区切りで止めてある。

| 項目 | 状態 |
|---|---|
| 1a のうち fixture の id: パン屋・カフェの分類・品目・お知らせの id を `"<collection>/<読める鍵>"` の UUIDv5 にし、品目の `category` も分類の新しい id にする | 済（b1b9f39a）。パン屋・カフェの頁の出力は変わらない（固定の sha256 のまま。頁のコードは id を書かず、並び順と名前が同じ品目も無い） |
| 1b `imageKind` の選択肢を 3 値にする（§6 1b の推奨案） | 済（b1b9f39a）。`bakery.pages.yml`・`cafe.pages.yml` を再生成。生成画像の付け替えは今までどおり `CONTENT_GENERATED_AS_SHOP` で止まる |
| 既知の保存失敗（id が UUID でない・`imageKind` が選択肢に無い） | 0 件（b1b9f39a の試験が 0 件を要求する） |
| 1a のうち `migrate-ids` を分類・品目と参照の書き換えへ広げる | **未着手** |
| §5-7 の構造化データの禁じた鍵の検査（`seo-check.ts`） | **未着手** |
| §2 の業種の型の許可一覧（`SiteSeo.businessType` を閉じた型にする） | **未着手** |
| 1c パン屋の SEO・CSP・問い合わせの opt-in（品目の個別頁と門を含む） | **未着手**（§8-2 の判断が先） |

### 第 1 段: パン屋を SEO・CSP・問い合わせに opt-in

前提として、パン屋・カフェの CMS の既知の問題（`cms-live-trial-results.md` の「パン屋・カフェの既知の問題」）を先に直す。

**1a. id の UUID 化とカテゴリ参照の移行**

- `migrate-ids.ts`（と `delivery-template/migrate-ids.mjs`）の対象に `categories`・`menu` を足す。カテゴリの新しい id は `uuidV5("categories/<旧 id>")`、メニューの `category` は同じ式で書き換える（決定的なので、カテゴリの書き換えと参照の書き換えが必ず一致する）。
- 拒否（何も書かない）: 参照先のカテゴリが無い品目、`"category"` の値が本文に 1 回だけ現れない品目、書き換え後に参照が新しい id の集合に入らない場合。カテゴリと品目を**まとめて**検査してから書く（片方だけ書かれる状態を作らない）。
- 試験の fixture（`fixtures.ts`・`cafe-fixtures.ts`）の id も UUIDv5 にする。注意: `writeFixture` はファイル名 = id なので、読み込み順（ファイル名の順）が変わる。`viewOf` は並び順 → 名前で並べ、同じ並び順・同じ名前の品目だけが読み込み順に依る。固定出力の試験で変化が無いことを確かめ、変わる fixture があれば並び順で区別する。

**1b. `imageKind` の選択肢の不一致**

- 現状: `.pages.yml` の選択肢は `generated`／`shop`、内容は `customer_cms`／`shop_provided` を含む → CMS で「Invalid option」。
- 案（人の判断が要る）: 選択肢を 3 つの値そのものにする（`generated`「イメージ素材（Second Root が用意）」、`shop_provided`「店の写真（受け渡し済み）」、`customer_cms`「店の写真（自分で追加）」）。店が生成画像を「店の写真」に付け替えても、`CONTENT_GENERATED_AS_SHOP`（受け渡し記録の SHA-256 の照合）で build が止まるので、イメージ表示は外れない。既存の `shop` は読み込み時に `customer_cms` として扱う（現行の後方互換）。
- 別案: 自動車施工と同じく区分を CMS に出さない。ただし品目の既定は `generated`（安全側）なので、店が自分の写真を上げると「イメージ」と表示される。どちらにするかは owner の判断（文書では 1 案目を推す）。

**1c. パン屋の SEO・CSP・問い合わせ**

- `BAKERY_SITE` に `seo` を付ける: `businessType: "Bakery"`、`fictional: true`（indexing on は拒否されたまま）、品目の `DetailPages`（接頭辞 `/items/`、§4.1 の門）、パンくず「ホーム › 商品 › 品名」。
- `BAKERY_PROFILE` に `inquiryLinks: true`（文言は「電話でのお問い合わせ」等、パン屋の頁のコードの語）。住所スイッチは付けない（来店型、既定は表示）。
- CSP は `seo` の opt-in に付いて `_headers` で出る（現行の作り）。パン屋の頁は script も inline style も無いので追加の許可は無い。
- `lastmod.mjs` を collection の一覧で動くようにする（works と menu）。
- `localBusiness` に `menu`（`/#menu` の URL）を、メニューの区画があるときだけ足す（§5-6）。

**第 1 段の試験**

- 移行: カテゴリと参照が同じ UUID になる／2 回目は何も変えない／参照先の無い品目・値が 2 回現れる品目で全体を拒否し何も書かない／既に UUID の id は保つ。
- CMS: パン屋・カフェの `.pages.yml` の `imageKind` の選択肢が内容の値をすべて含む（`pages-cms-validate.ts` で全 fixture を検証）、Sveltia の設定も同じ。
- SEO: 品目の門（短い説明・重複・生成写真だけ・非表示の分類のそれぞれで noindex と理由）、title の（2）、`/items/<UUID>/` の頁、非表示の品目は頁なし、`seo-check.ts` が指摘ゼロ、indexing on は `SEO_FICTIONAL_SITE`。
- 構造化データ: `@type` が `Bakery`、禁じた鍵が無い（新しい検査で、わざと `offers` を入れた頁が止まること）。
- 自動車施工: 包み直し後も `AUTO_SITE` の出力（頁・`_headers`・sitemap）がバイト単位で同じ。
- カフェ: 何も opt-in しない。出力は**変わらない**（固定の sha256 のまま）。

**固定出力（パン屋）の扱い**

- `buildSite` は `site.seo` があると indexing off でも頁を計画し、トップに meta description と `noindex, nofollow` を入れるので、パン屋のトップの HTML は**意図して変わる**。PR (4) の前例と同じく、試験に「SEO で足した head の行・問い合わせの区画・品目への個別リンクを取り除く変換」を置き、取り除くと記録済みの sha256 に戻ることを示してから、新しい値を記録する。変わる理由（opt-in で head と問い合わせが加わる）を試験のコメントに書く。戻す変換は書き換える範囲の中の変化を隠しうるので、**数の確かめ**（個別頁へのリンクの数、問い合わせの区画の数など）と、新しい sha256 の記録を組み合わせる（#365 と同じ）。
- 品目への個別リンクをトップのカードに付けるかは、門を通った品目だけにするか全部にするかで出力が変わる。全部に付ける（頁は常にある。noindex は検索の扱いだけ）方が一覧と頁の対応が単純。

### 第 2 段: 美容室・工務店は fixture と profile だけ

- 目的は「モデルと門と構造化データの型が業種の違いに耐えるか」を試験で確かめること。頁のデザイン（`render`）は作らず、試験用の最小の描画（Q1 を通る程度）にする。デザインは `second-root-design-director` の手順で別に行う。
- 美容室: `menu`（施術を品目として。分類 = カット・カラー等）＋拡張 `duration`（所要時間の自由記述）＋ collection `styles`（写真・説明・長さ等のタグ）。型 `HairSalon`。スタイルの個別頁の門に掲載同意の記録を入れる（記録の形は B の権利記録に合わせる）。
- 工務店: collection `cases`（工事の種類・地域・工期・説明・写真 1〜n、施工前／後）。型 `GeneralContractor`（事実表で総合請負でなければ `HomeAndConstructionBusiness`）。住所スイッチを出す。住所非公開なら LocalBusiness を出さない（現行の規則）。「対応地域」は事実の 1 行で、地域別頁は作らない。
- 試験: 内容モデルの拒否（無効な collection の内容、地域の番地、施工前／後の重複）、門、型の許可一覧、`.pages.yml`／Sveltia の生成と検証、`seo-check.ts` の指摘ゼロ。
- `Work`（自動車）を `cases` と共通にしない。共通にするのは写真の配列・施工前／後の役割の検査・門の部品（説明の長さ・重複・代替文）だけで、関数として切り出す。

### 第 3 段: 飲食店（共有モデルに手を入れる部分）

- 営業時間の複数区間（昼・夜）: `ShopInfo.hours` の 1 日 1 区間を変えると全店に影響するので、拡張として「区間の配列」を足し、拡張の無い店の内容と出力は変えない。構造化データは区間ごとの `OpeningHoursSpecification`。
- 季節の品: 品目に「表示期間」を足すか、お知らせで扱うかを決める（自動で表示を切り替えるなら、build の日付 `today` で決まる＝ build が走らないと切り替わらない点を明記）。
- 予約: 外部の予約ページへのリンクだけ（埋め込みなし、CSP は変えない）。URL の欄は許可するホストの一覧を持つ（任意の URL を店が入れられると、リンク先の安全を保証できない）。
- 地図の埋め込みを望む店だけ `MAPS_EMBED_CSP`（今は無効、API キーと課金アカウントの用意が要る）。

## 7. 危険と対策

| 危険 | 対策 |
|---|---|
| 共通化のしすぎで、業種の違い（実績は売り物でない等）が汎用モデルに隠れる | collection は業種ごとに分け、共通にするのは門・頁計画・検査の部品だけ（§3） |
| 移行でカテゴリと参照がずれ、build が `CONTENT_UNKNOWN_CATEGORY` で止まる | 決定的な UUIDv5、まとめて検査してから書く、乾式実行が既定 |
| 生成の「イメージ」写真の品目が検索に出て、実物と違う見た目を示す | 品目の門で生成写真だけの品目を noindex、`ImageObject` 等も出さない |
| 価格を構造化データにして税込／税抜を取り違える、存在しない価格を示す | `Offer` を出さない。禁じた鍵の検査で止める |
| 美容室の人物写真の同意が無いまま公開 | 同意の記録を門に入れる。C の写真の同意確認を CMS にどう出すかは人の判断 |
| 工務店の施主が特定される | 地域は市区町村まで、写真の位置情報を落とす、検査で番地らしい文字を拒否 |
| パン屋の固定出力の変更で、意図しない変化が紛れる | 「戻す変換」で記録済みの値に戻ることを示してから記録し直す。カフェは変えない |
| 実験のコードと試行中のリポジトリ（自動車施工店の live trial）が食い違う | この計画は `experiments/pages-cms` の中だけ。試行のリポジトリ・サイトは触らない。納品物への反映は別の判断 |
| `/admin/*` の `_headers` の一致の仕方が Pages で未確認 | 現行どおり（`seo.ts` の注記）。業種の追加では変えない |

## 8. 人が決めること

1. `imageKind` を CMS に 3 値で見せるか、出さないか（§6 1b）。→ 3 値の案を `feature/dev380-trade-step1` で実装済み（develop へのマージは未了。§6.0）。
2. パン屋の品目の個別頁を作るか（作るなら §4.1 の門の数値）。作らない場合も第 1 段の残り（UUID・CSP・問い合わせ）は進められる。
3. 美容室のスタイル写真の同意の記録の形と、CMS での確認欄の要否。
4. 飲食店の外部予約リンクの許可ホストの一覧。

## 9. ヒアリング → 制作仕様 → CMS の設定とのつながり（2026-11-30 追記）

Second Root は事業の流れ全体（見込み客 → ヒアリング → 仕様 → 素材 → 制作 → 納品 → 請求 → 入金 → 利益）を標準にする方針になった。この文書の範囲はその中の「仕様 → 制作 → 納品」の CMS・SEO の部分で、業種の形（trade profile）がつなぎ目になる。

```
ヒアリングの結果（事実）
  → 制作仕様（業種・頁の種類・collection・欄・個別頁の有無・構造化データの型・問い合わせ・住所の公開）
  → trade profile（ShopProfile と SiteSeo の値。コードの許可一覧の中から選ぶだけ）
  → CMS の設定（.pages.yml・Sveltia の設定を profile から生成。今の pages-config.ts / sveltia-config.ts のまま）
  → 頁のコード・build・公開前検査
```

- **仕様が決め、コードは選ぶだけ**: 制作仕様の各項目は、profile の既にある鍵に対応させる。collection → `ShopProfile.collections`、業種の拡張の欄 → `extensions`、住所の公開 → `addressPrivacy` と `shop.addressPublic`、問い合わせ → `inquiryLinks` と `shop.phone`・`email`・`lineId`、構造化データの型 → `SiteSeo.businessType`（許可一覧の中）、個別頁の有無と門 → §4 の `DetailPages`。仕様にあってもこの対応表に無い項目（新しい欄・新しい collection）は、自動で作らずコードの変更（試験付き）として扱う。
- **事実だけを渡す**: ヒアリングで確かめていない値（`priceRange`・料理の種類・予約の可否・対応地域など）は仕様で空のままにし、profile も構造化データも出さない（§5、Identity Lock と同じ）。
- **頁の種類と collection の候補**は、業種ごとの情報構造の調査（`docs/design/info-structure-research/`）を正本にする。この文書は、その候補を CMS の collection・欄・門・構造化データへ写すときの規則（§3〜§5）を持つ。
- 仕様の書式（どの道具で書き、どう検査して profile へ変換するか）はこの文書では決めない。ヒアリングと仕様の標準の側で決め、決まったら §3 の対応を試験で固定する。
