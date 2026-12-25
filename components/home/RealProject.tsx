import Image from "next/image";
import { IconCheck, IconLayout, IconRefresh, IconExternal, Dots, LeafBranch } from "./Decor";
import Jp from "./Jp";

const BUILT = ["情報設計", "オリジナルデザイン", "スマートフォン対応", "商品管理画面(CMS)"];
const EDITABLE = ["商品の追加", "商品の編集", "商品の削除", "トップに出す商品の設定", "売り切れ表示", "季節限定表示"];

/**
 * A proposal demo made for a real shop. Presented as a single large work
 * panel — the device composition is the hero of the section and the facts
 * sit beside it as chips, not prose.
 *
 * Wording note: this was built as a proposal. It was not commissioned and
 * has never been published, so do not call it a 実績 / 受注案件, do not say
 * 公開後, and do not claim any effect on the shop's customers. The product
 * photos in the demo's menu page were generated images, so that screen is
 * not shown here.
 */
export default function RealProject() {
  const live = process.env.NEXT_PUBLIC_BROT_YANAGI_URL;

  return (
    <section className="section" id="works" aria-labelledby="rp-h">
      <div className="container">
        <div className="rp-stage">
          <Dots className="decor rp-dots" cols={5} rows={4} />
          <LeafBranch className="decor rp-leaf" />
          <span className="rp-circle" aria-hidden="true" />

          <div className="rp-stage-in">
            <div className="rp-visual">
              <div className="mock mock--lg">
                <div className="mock-laptop">
                  <div className="mock-laptop-screen">
                    <Image
                      src="/screenshots-source/home-desktop.jpg"
                      alt="Brot Yanagi 向け提案デモのトップページ(PC表示)のスクリーンショット"
                      width={1600}
                      height={1283}
                      sizes="(max-width:960px) 92vw, 52vw"
                    />
                  </div>
                  <div className="mock-laptop-base" />
                </div>
                <div className="mock-phone">
                  <div className="mock-phone-screen">
                    <Image
                      src="/screenshots-source/home-mobile.jpeg"
                      alt="Brot Yanagi 向け提案デモのトップページ(スマートフォン表示)のスクリーンショット"
                      width={710}
                      height={1536}
                      sizes="170px"
                    />
                  </div>
                </div>
                <div className="mock-chip mock-chip--l">
                  <Image
                    src="/screenshots-source/interior-photo-crop.jpeg"
                    alt="Brot Yanagi の店内"
                    width={608}
                    height={833}
                    sizes="200px"
                  />
                </div>
              </div>
            </div>

            <div className="rp-info">
              <p className="label-en">Proposal Demo</p>
              <span className="rp-badge">提案用に制作したデモ</span>
              <h2 className="rp-title" id="rp-h">
                Brot Yanagi<span>パン屋</span>
              </h2>
              <p className="rp-sub">
                <Jp t="名古屋・金山の｜実在するパン屋さんへの｜提案用に、｜Second Rootが｜制作したデモサイトです。｜店舗の公式サイトとしては｜公開していません。" />
              </p>
              <p className="rp-value">
                <b>
                  <Jp t="専門知識がなくても｜店舗側で商品情報を｜変更できるように、" />
                </b>
                <Jp t="管理画面も｜作りました。" />
              </p>

              <div className="rp-panels">
                <div className="rp-panel rp-panel--green">
                  <h3 className="rp-panel-h">
                    <IconLayout style={{ width: 20, height: 20, color: "var(--green)" }} />
                    このデモで制作したもの
                  </h3>
                  <ul className="rp-chips">
                    {BUILT.map((t) => (
                      <li key={t}>
                        <IconCheck />
                        {t}
                      </li>
                    ))}
                  </ul>
                </div>

                <div className="rp-panel rp-panel--gold">
                  <h3 className="rp-panel-h">
                    <IconRefresh style={{ width: 20, height: 20, color: "var(--gold)" }} />
                    管理画面でできること
                  </h3>
                  <ul className="rp-chips">
                    {EDITABLE.map((t) => (
                      <li key={t}>
                        <IconCheck />
                        {t}
                      </li>
                    ))}
                  </ul>
                </div>
              </div>

              <div className="rp-foot">
                {live && (
                  <a
                    className="btn btn--outline btn--sm"
                    href={live}
                    target="_blank"
                    rel="noopener noreferrer"
                    data-ga="external_work_click"
                  >
                    サイトを見る
                    <IconExternal />
                  </a>
                )}
                <p className="rp-note">
                  <Jp t="※ 掲載内容は｜店舗様の許可を｜得ています。" />
                </p>
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
