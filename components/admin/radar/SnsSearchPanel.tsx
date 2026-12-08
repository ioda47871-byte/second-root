"use client";

import { useRef, useState, useTransition } from "react";
import Link from "next/link";
import styles from "@/components/admin/admin.module.css";
import radar from "@/components/admin/radar/radar.module.css";
import { searchSns } from "@/app/admin/sales/_actions/radar-sns";
import { safePermalink } from "@/lib/radar/sns/classify";
import {
  DEMAND_LABELS,
  EXCLUDE_LABELS,
  SNS_PLATFORMS,
  SNS_PLATFORM_LABELS,
  SNS_PROFILES,
  type ExcludeReason,
  type SnsPlatform,
  type SnsProfileId,
} from "@/lib/radar/sns/model";
import type { SnsResultItem, SnsSearchResult } from "@/lib/radar/sns/search";

// Results, judgments and counts live only in this component's state: closing
// or reloading the tab discards them. Nothing is written to localStorage, the
// clipboard, the server or the Business Radar candidate list. The run log
// keeps numbers only (no post id, link, name or text). Changing the profile,
// SNS or search clears the shown results so a draft never mixes with another
// search's results.

type OkResult = Extract<SnsSearchResult, { ok: true }>;
type HumanVerdict = "relevant" | "not_relevant";

type RunLog = {
  n: number;
  platform: SnsPlatform;
  preset: string;
  mode: "demo" | "live";
  received: number;
  shown: number;
  candidates: number;
  autoExcluded: Partial<Record<ExcludeReason, number>>;
  duplicates: number;
  relevant: number;
  notRelevant: number;
  startedAt: number;
  lastJudgedAt: number | null;
};

const AUTHOR_LABELS = { business: "事業者（推定）", individual: "個人（推定）", unknown: "判別できない" } as const;

const keyOf = (item: SnsResultItem) => `${item.post.platform}:${item.post.id}`;

export default function SnsSearchPanel({ liveConfigured }: { liveConfigured: boolean }) {
  const [profileId, setProfileId] = useState<SnsProfileId>("second-root");
  const [platform, setPlatform] = useState<SnsPlatform>("threads");
  const profile = SNS_PROFILES[profileId];
  const presets = profile.presets.filter((p) => p.platforms.includes(platform));
  const [presetId, setPresetId] = useState<string>(presets[0]?.id ?? "");
  const [result, setResult] = useState<OkResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [verdicts, setVerdicts] = useState<Record<string, HumanVerdict>>({});
  const [confirmed, setConfirmed] = useState<Record<string, boolean>>({});
  const [runs, setRuns] = useState<RunLog[]>([]);
  const [showExcluded, setShowExcluded] = useState(false);
  const [pending, startTransition] = useTransition();
  // Seen keys for the duplicate count, in memory only for this tab.
  const seen = useRef<Set<string>>(new Set());

  const activePreset = presets.find((p) => p.id === presetId) ?? presets[0];

  function clearShown() {
    setResult(null);
    setVerdicts({});
    setConfirmed({});
    setError(null);
    setShowExcluded(false);
  }

  function choose(nextProfile: SnsProfileId, nextPlatform: SnsPlatform) {
    clearShown();
    setProfileId(nextProfile);
    setPlatform(nextPlatform);
    const first = SNS_PROFILES[nextProfile].presets.find((p) => p.platforms.includes(nextPlatform));
    setPresetId(first?.id ?? "");
  }

  function run() {
    if (!activePreset || pending) return;
    clearShown();
    const label = activePreset.label;
    startTransition(async () => {
      let res: SnsSearchResult;
      try {
        res = await searchSns({ profileId, platform, presetId: activePreset.id });
      } catch {
        setError("検索できませんでした。ログインの状態を確認して、もう一度お試しください。");
        return;
      }
      if (!res.ok) {
        setError(res.error);
        return;
      }
      let duplicates = 0;
      for (const item of res.items) {
        const k = keyOf(item);
        if (seen.current.has(k)) duplicates++;
        seen.current.add(k);
      }
      setResult(res);
      setRuns((prev) => [
        ...prev,
        {
          n: prev.length + 1,
          platform: res.query.platform,
          preset: label,
          mode: res.mode,
          received: res.summary.received,
          shown: res.summary.shown,
          candidates: res.summary.candidates,
          autoExcluded: res.summary.excluded,
          duplicates,
          relevant: 0,
          notRelevant: 0,
          startedAt: Date.now(),
          lastJudgedAt: null,
        },
      ]);
    });
  }

  function judge(item: SnsResultItem, value: HumanVerdict) {
    const next = { ...verdicts, [keyOf(item)]: value };
    setVerdicts(next);
    const values = Object.values(next);
    setRuns((prev) => {
      if (prev.length === 0) return prev;
      const last = prev[prev.length - 1];
      return [...prev.slice(0, -1), { ...last, relevant: values.filter((v) => v === "relevant").length, notRelevant: values.filter((v) => v === "not_relevant").length, lastJudgedAt: Date.now() }];
    });
  }

  const items = result?.items ?? [];
  const candidates = items.filter((i) => i.assessment.candidate);
  const excluded = items.filter((i) => !i.assessment.candidate);
  const resultProfile = result ? SNS_PROFILES[result.query.profileId] : null;

  return (
    <div className={radar.wrap}>
      <p className={styles.muted}>
        <Link href="/admin/sales/radar">← Business Radar に戻る</Link>
      </p>
      <h1 className={styles.h1}>SNS検索（Business Radar）</h1>
      <p className={liveConfigured ? styles.warn : styles.muted} role="note">
        {liveConfigured
          ? "実データの検索の設定があります。ローカルの開発サーバーで、Second Root の明示的な依頼・公式の募集の検索だけが実データで動きます。"
          : "架空データで動作しています。表示される投稿・アカウントはすべて架空です。"}
        検索結果はこの画面に一時的に表示するだけで、保存しません。ページを閉じると消えます。記録するのは匿名の件数だけです。
      </p>

      <section className={styles.card} aria-labelledby="sns-search">
        <h2 id="sns-search" className={styles.h2}>1. 検索する</h2>
        <div className={styles.form}>
          <label className={styles.label}>
            対象の事業者
            <select className={styles.input} value={profileId} disabled={pending} onChange={(e) => choose(e.target.value as SnsProfileId, platform)}>
              {Object.values(SNS_PROFILES).map((p) => (
                <option key={p.id} value={p.id}>
                  {p.label}
                </option>
              ))}
            </select>
          </label>
          <fieldset className={radar.platforms} aria-label="SNS" disabled={pending}>
            {SNS_PLATFORMS.map((p) => (
              <button key={p} type="button" className={p === platform ? styles.primary : styles.secondary} aria-pressed={p === platform} onClick={() => choose(profileId, p)}>
                {SNS_PLATFORM_LABELS[p]}
              </button>
            ))}
          </fieldset>
          <label className={styles.label}>
            検索の種類
            <select
              className={styles.input}
              value={activePreset?.id ?? ""}
              disabled={pending || presets.length === 0}
              onChange={(e) => {
                clearShown();
                setPresetId(e.target.value);
              }}
            >
              {presets.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.label}（{p.mode === "tag" ? "#" : ""}
                  {p.q}）
                </option>
              ))}
            </select>
          </label>
          <div className={styles.actions}>
            <button type="button" className={styles.primary} onClick={run} disabled={pending || !activePreset}>
              {pending ? "検索中…" : "検索"}
            </button>
          </div>
          {error && (
            <p className={styles.error} role="alert">
              {error}
            </p>
          )}
        </div>
      </section>

      {result && resultProfile && (
        <section className={styles.card} aria-labelledby="sns-candidates">
          <h2 id="sns-candidates" className={styles.h2}>
            2. 要確認の候補（{candidates.length} 件／受信 {result.summary.received} 件）
          </h2>
          <p className={styles.muted}>
            {result.mode === "demo" ? "架空データの結果です。" : "実データの結果です。対象外の投稿は表示せず、件数だけを記録しています。"}
            候補は自動判定による推定です。投稿の原典を開き、事業者自身の明示的な依頼・公式の募集であることを確認してから、連絡方法と下書きを表示します。
          </p>
          {candidates.length === 0 && <p className={styles.muted}>条件に合う候補はありませんでした。</p>}
          <ul className={styles.list}>
            {candidates.map((item) => (
              <CandidateCard
                key={keyOf(item)}
                item={item}
                approach={item.assessment.demand === "none" ? null : resultProfile.firstApproach[item.assessment.demand]}
                draft={item.assessment.demand === "none" ? null : resultProfile.draft[item.assessment.demand]}
                confirmed={Boolean(confirmed[keyOf(item)])}
                onConfirm={() => setConfirmed((c) => ({ ...c, [keyOf(item)]: true }))}
                verdict={verdicts[keyOf(item)]}
                onJudge={judge}
              />
            ))}
          </ul>
          {result.mode === "demo" && excluded.length > 0 && (
            <>
              <button type="button" className={styles.secondary} onClick={() => setShowExcluded((v) => !v)} aria-expanded={showExcluded}>
                {showExcluded ? "対象外を隠す" : `対象外 ${excluded.length} 件の理由を表示（架空データ）`}
              </button>
              {showExcluded && (
                <ul className={styles.list}>
                  {excluded.map((item) => (
                    <li key={keyOf(item)} className={styles.card}>
                      <div className={styles.badges}>
                        <span className={styles.badge}>{SNS_PLATFORM_LABELS[item.post.platform]}</span>
                        <span className={styles.badgeWarn}>架空</span>
                        <span className={styles.badgeNg}>{item.assessment.excluded ? EXCLUDE_LABELS[item.assessment.excluded] : "対象外"}</span>
                      </div>
                      <p className={radar.postText}>{item.post.text}</p>
                    </li>
                  ))}
                </ul>
              )}
            </>
          )}
        </section>
      )}

      <section className={styles.card} aria-labelledby="sns-counts">
        <h2 id="sns-counts" className={styles.h2}>3. 匿名の件数（この画面だけ）</h2>
        {runs.length === 0 ? (
          <p className={styles.muted}>まだ検索していません。</p>
        ) : (
          <div className={styles.tableWrap}>
            <table>
              <thead>
                <tr>
                  <th>#</th>
                  <th>SNS</th>
                  <th>検索</th>
                  <th>データ</th>
                  <th>受信</th>
                  <th>候補</th>
                  <th>自動で対象外（理由）</th>
                  <th>該当</th>
                  <th>該当しない</th>
                  <th>未判定</th>
                  <th>重複</th>
                  <th>判定までの秒数</th>
                </tr>
              </thead>
              <tbody>
                {runs.map((r) => (
                  <tr key={r.n}>
                    <td>{r.n}</td>
                    <td>{SNS_PLATFORM_LABELS[r.platform]}</td>
                    <td>{r.preset}</td>
                    <td>{r.mode === "demo" ? "架空" : "実データ"}</td>
                    <td>{r.received}</td>
                    <td>{r.candidates}</td>
                    <td>
                      {Object.entries(r.autoExcluded)
                        .map(([k, v]) => `${EXCLUDE_LABELS[k as ExcludeReason]} ${v}`)
                        .join("、") || "0"}
                    </td>
                    <td>{r.relevant}</td>
                    <td>{r.notRelevant}</td>
                    <td>{Math.max(0, r.candidates - r.relevant - r.notRelevant)}</td>
                    <td>{r.duplicates}</td>
                    <td>{r.lastJudgedAt ? Math.round((r.lastJudgedAt - r.startedAt) / 1000) : "－"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}

function CandidateCard({
  item,
  approach,
  draft,
  confirmed,
  onConfirm,
  verdict,
  onJudge,
}: {
  item: SnsResultItem;
  approach: string | null;
  draft: string | null;
  confirmed: boolean;
  onConfirm: () => void;
  verdict: HumanVerdict | undefined;
  onJudge: (item: SnsResultItem, value: HumanVerdict) => void;
}) {
  const { post, assessment: a } = item;
  const link = post.demo ? null : safePermalink(post.platform, post.permalink);
  return (
    <li className={styles.card} data-testid="sns-candidate">
      <div className={styles.badges}>
        <span className={styles.badge}>{SNS_PLATFORM_LABELS[post.platform]}</span>
        {post.demo && <span className={styles.badgeWarn}>架空</span>}
        <span className={styles.badgeOk}>要確認の候補</span>
        <span className={styles.badge}>{DEMAND_LABELS[a.demand]}</span>
        <span className={styles.badge}>{AUTHOR_LABELS[a.author]}</span>
      </div>
      <p className={styles.itemTitle}>{post.authorName ?? "（アカウント名は取得していません）"}</p>
      <p className={styles.meta}>
        {post.postedAt ? new Date(post.postedAt).toLocaleString("ja-JP", { timeZone: "Asia/Tokyo" }) : "日時不明"}
        {" ・ "}
        {link ? (
          <a href={link} target="_blank" rel="noopener noreferrer nofollow">
            原典を開く
          </a>
        ) : (
          <span>架空の投稿のため原典はありません</span>
        )}
      </p>
      <p className={radar.postText}>{post.text}</p>
      {a.facts.length > 0 && (
        <>
          <p className={styles.label}>事実（投稿の記載）</p>
          <ul className={radar.facts}>
            {a.facts.map((f) => (
              <li key={f}>{f}</li>
            ))}
          </ul>
        </>
      )}
      {a.inferences.length > 0 && (
        <>
          <p className={styles.label}>推定</p>
          <ul className={radar.facts}>
            {a.inferences.map((f) => (
              <li key={f}>{f}</li>
            ))}
          </ul>
        </>
      )}
      {!confirmed ? (
        <div className={styles.actions}>
          <button type="button" className={styles.secondary} onClick={onConfirm}>
            原典で、事業者自身の明示的な依頼・募集だと確認した
          </button>
        </div>
      ) : (
        approach &&
        draft && (
          <>
            <p className={styles.label}>最初の連絡方法</p>
            <p>{approach}</p>
            <p className={styles.label}>営業文のひな形（個別の文章ではありません。［］は本人が記入し、送信も本人が行う）</p>
            <pre className={radar.draft}>{draft}</pre>
          </>
        )
      )}
      <div className={styles.actions}>
        <button type="button" className={verdict === "relevant" ? styles.primary : styles.secondary} aria-pressed={verdict === "relevant"} onClick={() => onJudge(item, "relevant")}>
          該当
        </button>
        <button type="button" className={verdict === "not_relevant" ? styles.primary : styles.secondary} aria-pressed={verdict === "not_relevant"} onClick={() => onJudge(item, "not_relevant")}>
          該当しない
        </button>
      </div>
    </li>
  );
}
