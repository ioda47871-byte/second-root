"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import styles from "@/components/admin/admin.module.css";
import radar from "@/components/admin/radar/radar.module.css";
import { searchSns } from "@/app/admin/sales/_actions/radar-sns";
import { safePermalink } from "@/lib/radar/sns/classify";
import {
  DEMAND_LABELS,
  EXCLUDE_LABELS,
  EXCLUDE_REASONS,
  SNS_PLATFORMS,
  SNS_PLATFORM_LABELS,
  SNS_PROFILES,
  type ExcludeReason,
  type SnsPlatform,
  type SnsProfileId,
} from "@/lib/radar/sns/model";
import type { SnsResultItem, SnsSearchResult } from "@/lib/radar/sns/search";

// Results and judgments live only in this component's state: closing or
// reloading the tab discards them. Nothing is written to localStorage, the
// clipboard, the server or the Business Radar candidate list. The run log
// keeps numbers only (no post id, link, name or text).

type Judgment = "relevant" | ExcludeReason;

type RunLog = {
  n: number;
  platform: SnsPlatform;
  preset: string;
  mode: "demo" | "live";
  total: number;
  autoCandidates: number;
  relevant: number;
  excluded: Partial<Record<ExcludeReason, number>>;
};

const AUTHOR_LABELS = { business: "事業者（推定）", individual: "個人（推定）", unknown: "判別できない" } as const;

export default function SnsSearchPanel({ live }: { live: boolean }) {
  const [profileId, setProfileId] = useState<SnsProfileId>("second-root");
  const [platform, setPlatform] = useState<SnsPlatform>("threads");
  const profile = SNS_PROFILES[profileId];
  const presets = profile.presets.filter((p) => p.platforms.includes(platform));
  const [presetId, setPresetId] = useState<string>(presets[0]?.id ?? "");
  const [result, setResult] = useState<Extract<SnsSearchResult, { ok: true }> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [judgments, setJudgments] = useState<Record<string, Judgment>>({});
  const [runs, setRuns] = useState<RunLog[]>([]);
  const [showAll, setShowAll] = useState(false);
  const [pending, startTransition] = useTransition();

  const activePreset = presets.find((p) => p.id === presetId) ?? presets[0];

  function choose(nextProfile: SnsProfileId, nextPlatform: SnsPlatform) {
    setProfileId(nextProfile);
    setPlatform(nextPlatform);
    const first = SNS_PROFILES[nextProfile].presets.find((p) => p.platforms.includes(nextPlatform));
    setPresetId(first?.id ?? "");
  }

  function run() {
    if (!activePreset) return;
    setError(null);
    startTransition(async () => {
      const res = await searchSns({ profileId, platform, presetId: activePreset.id });
      if (!res.ok) {
        setError(res.error);
        return;
      }
      setResult(res);
      setJudgments({});
      setRuns((prev) => [
        ...prev,
        { n: prev.length + 1, platform, preset: activePreset.label, mode: res.mode, total: res.summary.total, autoCandidates: res.summary.candidates, relevant: 0, excluded: {} },
      ]);
    });
  }

  function judge(item: SnsResultItem, value: Judgment) {
    const key = `${item.post.platform}:${item.post.id}`;
    const next = { ...judgments, [key]: value };
    setJudgments(next);
    setRuns((prev) => {
      if (prev.length === 0) return prev;
      const last = prev[prev.length - 1];
      const values = Object.values(next);
      const excluded: Partial<Record<ExcludeReason, number>> = {};
      for (const v of values) if (v !== "relevant") excluded[v] = (excluded[v] ?? 0) + 1;
      return [...prev.slice(0, -1), { ...last, relevant: values.filter((v) => v === "relevant").length, excluded }];
    });
  }

  const items = result?.items ?? [];
  const candidates = items.filter((i) => i.assessment.candidate);
  const others = items.filter((i) => !i.assessment.candidate);

  return (
    <div className={radar.wrap}>
      <p className={styles.muted}>
        <Link href="/admin/sales/radar">← Business Radar に戻る</Link>
      </p>
      <h1 className={styles.h1}>SNS検索（Business Radar）</h1>
      <p className={live ? styles.warn : styles.muted} role="note">
        {live ? "実データの検索が有効です（Threads・X の公式 API）。" : "架空データで動作しています。表示される投稿・アカウントはすべて架空です。"}
        検索結果はこの画面に一時的に表示するだけで、保存しません。ページを閉じると消えます。記録するのは匿名の件数だけです。
      </p>

      <section className={styles.card} aria-labelledby="sns-search">
        <h2 id="sns-search" className={styles.h2}>1. 検索する</h2>
        <div className={styles.form}>
          <label className={styles.label}>
            対象の事業者
            <select className={styles.input} value={profileId} onChange={(e) => choose(e.target.value as SnsProfileId, platform)}>
              {Object.values(SNS_PROFILES).map((p) => (
                <option key={p.id} value={p.id}>
                  {p.label}
                </option>
              ))}
            </select>
          </label>
          <fieldset className={radar.platforms} aria-label="SNS">
            {SNS_PLATFORMS.map((p) => (
              <button key={p} type="button" className={p === platform ? styles.primary : styles.secondary} aria-pressed={p === platform} onClick={() => choose(profileId, p)}>
                {SNS_PLATFORM_LABELS[p]}
              </button>
            ))}
          </fieldset>
          <label className={styles.label}>
            検索の種類
            <select className={styles.input} value={activePreset?.id ?? ""} onChange={(e) => setPresetId(e.target.value)} disabled={presets.length === 0}>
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

      {result && (
        <section className={styles.card} aria-labelledby="sns-candidates">
          <h2 id="sns-candidates" className={styles.h2}>
            2. 営業候補（{candidates.length} 件／結果 {items.length} 件）
          </h2>
          {result.mode === "demo" && <p className={styles.muted}>架空データの結果です。</p>}
          {candidates.length === 0 && <p className={styles.muted}>条件に合う候補はありませんでした。</p>}
          <ul className={styles.list}>
            {candidates.map((item) => (
              <ResultCard key={item.post.id} item={item} profileId={profileId} judgment={judgments[`${item.post.platform}:${item.post.id}`]} onJudge={judge} />
            ))}
          </ul>
          {others.length > 0 && (
            <>
              <button type="button" className={styles.secondary} onClick={() => setShowAll((v) => !v)} aria-expanded={showAll}>
                {showAll ? "対象外を隠す" : `対象外 ${others.length} 件を表示`}
              </button>
              {showAll && (
                <ul className={styles.list}>
                  {others.map((item) => (
                    <ResultCard key={item.post.id} item={item} profileId={profileId} judgment={judgments[`${item.post.platform}:${item.post.id}`]} onJudge={judge} />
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
                  <th>結果</th>
                  <th>自動判定の候補</th>
                  <th>該当（本人の判断）</th>
                  <th>対象外（本人の判断）</th>
                </tr>
              </thead>
              <tbody>
                {runs.map((r) => (
                  <tr key={r.n}>
                    <td>{r.n}</td>
                    <td>{SNS_PLATFORM_LABELS[r.platform]}</td>
                    <td>{r.preset}</td>
                    <td>{r.mode === "demo" ? "架空" : "実データ"}</td>
                    <td>{r.total}</td>
                    <td>{r.autoCandidates}</td>
                    <td>{r.relevant}</td>
                    <td>
                      {Object.entries(r.excluded)
                        .map(([k, v]) => `${EXCLUDE_LABELS[k as ExcludeReason]} ${v}`)
                        .join("、") || "0"}
                    </td>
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

function ResultCard({ item, profileId, judgment, onJudge }: { item: SnsResultItem; profileId: SnsProfileId; judgment: Judgment | undefined; onJudge: (item: SnsResultItem, value: Judgment) => void }) {
  const { post, assessment: a } = item;
  const profile = SNS_PROFILES[profileId];
  const link = safePermalink(post.platform, post.permalink);
  const [reason, setReason] = useState<ExcludeReason>(a.excluded ?? "not_demand");
  return (
    <li className={styles.card}>
      <div className={styles.badges}>
        <span className={styles.badge}>{SNS_PLATFORM_LABELS[post.platform]}</span>
        {post.demo && <span className={styles.badgeWarn}>架空</span>}
        <span className={a.candidate ? styles.badgeOk : styles.badgeNg}>{a.candidate ? `候補（${a.score}点）` : a.excluded ? EXCLUDE_LABELS[a.excluded] : "保留"}</span>
        <span className={styles.badge}>{DEMAND_LABELS[a.demand]}</span>
        <span className={styles.badge}>{AUTHOR_LABELS[a.author]}</span>
      </div>
      <p className={styles.itemTitle}>{post.authorName ?? "（アカウント名は取得していません）"}</p>
      <p className={styles.meta}>
        {post.postedAt ? new Date(post.postedAt).toLocaleString("ja-JP", { timeZone: "Asia/Tokyo" }) : "日時不明"}
        {link && (
          <>
            {" ・ "}
            <a href={link} target="_blank" rel="noopener noreferrer nofollow">
              投稿を開く
            </a>
          </>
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
      {a.candidate && a.demand !== "none" && (
        <>
          <p className={styles.label}>最初の連絡方法</p>
          <p>{profile.firstApproach[a.demand]}</p>
          <p className={styles.label}>営業文の下書き（［］は本人が記入。送信は本人が行う）</p>
          <pre className={radar.draft}>{profile.draft[a.demand]}</pre>
        </>
      )}
      <div className={styles.actions}>
        <button type="button" className={judgment === "relevant" ? styles.primary : styles.secondary} aria-pressed={judgment === "relevant"} onClick={() => onJudge(item, "relevant")}>
          該当
        </button>
        <select className={styles.input} value={reason} onChange={(e) => setReason(e.target.value as ExcludeReason)} aria-label="対象外の理由">
          {EXCLUDE_REASONS.map((r) => (
            <option key={r} value={r}>
              {EXCLUDE_LABELS[r]}
            </option>
          ))}
        </select>
        <button type="button" className={judgment && judgment !== "relevant" ? styles.primary : styles.secondary} aria-pressed={Boolean(judgment && judgment !== "relevant")} onClick={() => onJudge(item, reason)}>
          対象外
        </button>
      </div>
    </li>
  );
}
