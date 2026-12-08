"use client";

import { useEffect, useMemo, useState } from "react";
import styles from "@/components/admin/admin.module.css";
import radar from "@/components/admin/radar/radar.module.css";
import { buildResearchBrief } from "@/lib/radar/brief";
import { allowedNext, approve, currentState, editCandidate, transition } from "@/lib/radar/history";
import {
  CONTACT_METHODS,
  HISTORY_LABELS,
  LEAD_TYPE_LABELS,
  RECRUIT_LABELS,
  emptyWorkspace,
  type Candidate,
  type ContactMethod,
  type HistoryState,
  type RadarProfile,
  type RadarWorkspace,
} from "@/lib/radar/model";
import { parseImport } from "@/lib/radar/parse";
import { REVIEW_LABELS, candidateKeys, isApprovalValid, reviewCandidate, type ReviewStatus } from "@/lib/radar/review";
import { STORAGE_KEY, restoreWorkspace, serializeWorkspace, workspaceMetrics } from "@/lib/radar/store";

// Business Radar internal workspace (spec #z6s89a). Research only: there is
// no send action, no fetch, no crawler. Data stays in this browser
// (localStorage) until a DB table is separately approved.

const CONTACT_LABELS: Record<ContactMethod, string> = {
  official_form: "公式の問い合わせフォーム",
  official_email: "公式に公開されたメール",
  official_phone: "公式に公開された電話",
  platform_message: "募集サイトのメッセージ（相手が指定した経路）",
  public_procurement: "公募・入札の正式な手続き",
  visit: "店舗への訪問",
  unknown: "未定",
};

const PROFILE_FIELDS: [keyof RadarProfile, string][] = [
  ["name", "名称"],
  ["offer", "提供するもの"],
  ["regions", "対応地域"],
  ["priceAndCapacity", "価格・対応能力（事実確認済みのものだけ）"],
  ["wantedCustomers", "希望する客"],
  ["wantedPartners", "希望する提携先"],
];

function todayIso(now: Date): string {
  const jst = new Date(now.getTime() + 9 * 3_600_000);
  return jst.toISOString().slice(0, 10);
}

function statusBadge(status: ReviewStatus): string {
  if (status === "ready") return styles.badgeOk;
  if (status === "blocked" || status === "duplicate" || status === "expired") return styles.badgeNg;
  return styles.badgeWarn;
}

const NO_KEYS: string[] = [];

export default function RadarWorkspace({
  externalDncKeys = NO_KEYS,
  dncUnavailable = false,
  now: nowProp,
}: {
  externalDncKeys?: string[];
  dncUnavailable?: boolean;
  now?: string;
}) {
  const clock = () => (nowProp ? new Date(nowProp) : new Date());
  const [ws, setWs] = useState<RadarWorkspace>(emptyWorkspace);
  const [loaded, setLoaded] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [briefFocus, setBriefFocus] = useState<"customers" | "partners" | "both">("both");
  const [briefRegion, setBriefRegion] = useState("愛知県");
  const [brief, setBrief] = useState("");
  const [importText, setImportText] = useState("");
  const [filter, setFilter] = useState<ReviewStatus | "all">("all");
  const today = todayIso(clock());

  useEffect(() => {
    let raw: string | null = null;
    try {
      raw = window.localStorage.getItem(STORAGE_KEY);
    } catch {
      raw = null;
    }
    const { workspace, dropped } = restoreWorkspace(raw);
    setWs(workspace);
    if (dropped > 0) setNotice(`保存データのうち ${dropped} 件は形式が正しくないため読み込みませんでした。`);
    setLoaded(true);
  }, []);

  useEffect(() => {
    if (!loaded) return;
    try {
      window.localStorage.setItem(STORAGE_KEY, serializeWorkspace(ws));
    } catch {
      setNotice("このブラウザに保存できませんでした（容量の上限など）。JSON の書き出しで控えを取ってください。");
    }
  }, [ws, loaded]);

  const ctx = useMemo(() => ({ today, others: ws.candidates, dnc: ws.dnc, externalDncKeys }), [today, ws.candidates, ws.dnc, externalDncKeys]);
  const reviewed = useMemo(() => ws.candidates.map((c) => ({ c, r: reviewCandidate(c, ctx) })), [ws.candidates, ctx]);
  const metrics = useMemo(() => workspaceMetrics(ws, today, externalDncKeys), [ws, today, externalDncKeys]);
  const visible = reviewed
    .filter(({ r }) => filter === "all" || r.status === filter)
    .sort((a, b) => (a.r.deadline ?? "9999").localeCompare(b.r.deadline ?? "9999"));

  const update = (id: string, f: (c: Candidate) => Candidate) => setWs((w) => ({ ...w, candidates: w.candidates.map((c) => (c.id === id ? f(c) : c)) }));

  function generateBrief() {
    setBrief(
      buildResearchBrief({
        profile: ws.profile,
        focus: briefFocus,
        region: briefRegion,
        today,
        exclude: [...ws.candidates.map((c) => c.target), ...ws.dnc.map((d) => d.label)],
      }),
    );
  }

  function runImport() {
    const result = parseImport(importText, clock());
    if (result.fatal) {
      setNotice(`取り込めませんでした：${result.fatal}`);
      return;
    }
    setWs((w) => {
      const candidates = [...w.candidates, ...result.accepted];
      const after = { ...w, candidates };
      const reviews = result.accepted.map((c) => reviewCandidate(c, { today, others: candidates, dnc: w.dnc, externalDncKeys }));
      const run = {
        at: clock().toISOString(),
        imported: result.accepted.length,
        rejected: result.rejected.length,
        newCount: reviews.filter((r) => r.isNew).length,
        ready: reviews.filter((r) => r.status === "ready").length,
        hold: reviews.filter((r) => r.status !== "ready").length,
        duplicate: reviews.filter((r) => r.status === "duplicate").length,
        minutesResearch: null,
        minutesReview: null,
        costYen: null,
      };
      return { ...after, runs: [...w.runs, run] };
    });
    const rej = result.rejected.map((r) => `${r.index + 1}件目：${r.reasons.join("／")}`).join(" ");
    setNotice(`${result.accepted.length} 件を取り込みました（未審査）。${result.rejected.length > 0 ? `取り込まなかったもの ${result.rejected.length} 件。${rej}` : ""}`);
    setImportText("");
  }

  function addDnc(c: Candidate) {
    const keys = candidateKeys(c).filter((k) => !k.startsWith("source:"));
    const at = clock().toISOString();
    setWs((w) => ({
      ...w,
      dnc: [...w.dnc, ...keys.filter((k) => !w.dnc.some((d) => d.key === k)).map((key) => ({ key, label: c.target, addedAt: at }))],
      candidates: w.candidates.map((x) => (x.id === c.id && currentState(x) !== "dnc" ? { ...x, history: [...x.history, { state: "dnc" as HistoryState, at, note: "営業不要に登録" }] } : x)),
    }));
  }

  async function copy(text: string, what: string) {
    try {
      await navigator.clipboard.writeText(text);
      setNotice(`${what}をコピーしました。送信はこの画面からは行いません。`);
    } catch {
      setNotice("コピーできませんでした。テキストを選択してコピーしてください。");
    }
  }

  function exportJson() {
    const blob = new Blob([serializeWorkspace(ws)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `business-radar-${today}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
  }

  return (
    <div className={radar.wrap} data-testid="radar">
      <h1 className={styles.h1}>Business Radar（社内の営業先発掘）</h1>
      <p className={styles.muted}>
        調査・審査・連絡準備の記録だけを行う画面です。この画面から検索・送信・自動巡回はしません。データはこのブラウザだけに保存されます。
      </p>
      {notice && (
        <p className={styles.warn} role="status" data-testid="notice">
          {notice}
        </p>
      )}

      <section className={styles.card} aria-labelledby="radar-profile">
        <h2 id="radar-profile" className={styles.h2}>1. 事業者プロフィール</h2>
        <div className={styles.form}>
          {PROFILE_FIELDS.map(([key, label]) => (
            <label key={key} className={styles.label}>
              {label}
              <textarea className={styles.input} rows={2} value={ws.profile[key] as string} onChange={(e) => setWs((w) => ({ ...w, profile: { ...w.profile, [key]: e.target.value } }))} />
            </label>
          ))}
        </div>
      </section>

      <section className={styles.card} aria-labelledby="radar-brief">
        <h2 id="radar-brief" className={styles.h2}>2. 単発の調査依頼を作る</h2>
        <p className={styles.muted}>「依頼文を作る」は文章を作るだけで、検索はしません。依頼文を許可済みの AI・ブラウザの作業に貼り、返ってきた JSON を 3 に貼ります。</p>
        <div className={styles.form}>
          <label className={styles.label}>
            対象
            <select className={styles.input} value={briefFocus} onChange={(e) => setBriefFocus(e.target.value as typeof briefFocus)}>
              <option value="both">見込み客と提携先</option>
              <option value="customers">見込み客</option>
              <option value="partners">提携・協力先</option>
            </select>
          </label>
          <label className={styles.label}>
            地域
            <input className={styles.input} value={briefRegion} maxLength={100} onChange={(e) => setBriefRegion(e.target.value)} />
          </label>
          <div className={styles.actions}>
            <button type="button" className={styles.secondary} onClick={generateBrief} data-testid="make-brief">依頼文を作る</button>
            {brief && <button type="button" className={styles.secondary} onClick={() => copy(brief, "依頼文")}>依頼文をコピー</button>}
          </div>
          {brief && <textarea className={styles.input} rows={10} readOnly value={brief} data-testid="brief" aria-label="調査の依頼文" />}
        </div>
      </section>

      <section className={styles.card} aria-labelledby="radar-import">
        <h2 id="radar-import" className={styles.h2}>3. 調査結果（JSON）を取り込む</h2>
        <p className={styles.muted}>1 回 10 件まで。取り込んだ候補はすべて「未審査」で、本人の承認なしに連絡準備にはなりません。</p>
        <div className={styles.form}>
          <textarea className={styles.input} rows={6} value={importText} onChange={(e) => setImportText(e.target.value)} aria-label="調査結果の JSON" data-testid="import-text" />
          <div className={styles.actions}>
            <button type="button" className={styles.primary} onClick={runImport} disabled={!importText.trim()} data-testid="import">取り込む</button>
          </div>
        </div>
      </section>

      <section className={styles.card} aria-labelledby="radar-list">
        <h2 id="radar-list" className={styles.h2}>4. 候補（{visible.length} 件）</h2>
        <label className={styles.label}>
          表示
          <select className={styles.input} value={filter} onChange={(e) => setFilter(e.target.value as typeof filter)} data-testid="filter">
            <option value="all">すべて</option>
            {(Object.keys(REVIEW_LABELS) as ReviewStatus[]).map((s) => (
              <option key={s} value={s}>{REVIEW_LABELS[s]}</option>
            ))}
          </select>
        </label>
        {visible.length === 0 && <p className={styles.muted}>候補はありません（0 件のまま記録します）。</p>}
        <ul className={styles.list}>
          {visible.map(({ c, r }) => (
            <CandidateCard
              key={c.id}
              c={c}
              status={r.status}
              approveLocked={dncUnavailable}
              reasons={r.reasons}
              isNew={r.isNew}
              onEdit={(patch) => update(c.id, (x) => editCandidate(x, patch, clock()))}
              onApprove={() => {
                if (dncUnavailable) {
                  setNotice("除外リストを確認できないため、承認できません。再読み込みしてください。");
                  return;
                }
                const out = approve(c, r, clock());
                if (out.ok) update(c.id, () => out.candidate);
                setNotice(out.ok ? `「${c.target}」の文面と経路を承認しました。` : out.error);
              }}
              onTransition={(to, note) => {
                const out = transition(c, to, clock(), note, ctx);
                if (out.ok) update(c.id, () => out.candidate);
                setNotice(out.ok ? `「${c.target}」を「${HISTORY_LABELS[to]}」にしました（記録のみ。送信はしていません）。` : out.error);
              }}
              onDnc={() => addDnc(c)}
              onCopy={() => copy(c.draft, "提案文")}
            />
          ))}
        </ul>
      </section>

      <section className={styles.card} aria-labelledby="radar-metrics">
        <h2 id="radar-metrics" className={styles.h2}>5. 自社運用の計測</h2>
        <dl className={styles.metrics} data-testid="metrics">
          {(
            [
              ["候補", metrics.total],
              ["新着", metrics.new],
              ["連絡準備できる", metrics.ready],
              ["保留", metrics.hold],
              ["確認が古い", metrics.stale],
              ["期限切れ", metrics.expired],
              ["重複", metrics.duplicate],
              ["不可", metrics.blocked],
              ["手動で連絡", metrics.contacted],
              ["商談", metrics.meeting],
              ["成約", metrics.won],
            ] as const
          ).map(([label, n]) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd>{n}</dd>
            </div>
          ))}
        </dl>
        <p className={styles.muted}>取り込み {ws.runs.length} 回。調査・検品の時間と実費は、取り込みの記録ごとに書き出した JSON に追記して計測します。</p>
        <div className={styles.actions}>
          <button type="button" className={styles.secondary} onClick={exportJson}>JSON を書き出す</button>
        </div>
      </section>
    </div>
  );
}

function CandidateCard(props: {
  c: Candidate;
  status: ReviewStatus;
  approveLocked: boolean;
  reasons: string[];
  isNew: boolean;
  onEdit: (patch: Partial<Pick<Candidate, "draft" | "contactUrl" | "contactMethod">>) => void;
  onApprove: () => void;
  onTransition: (to: HistoryState, note: string) => void;
  onDnc: () => void;
  onCopy: () => void;
}) {
  const { c, status, reasons, isNew } = props;
  const [draft, setDraft] = useState(c.draft);
  const [next, setNext] = useState<HistoryState | "">("");
  const [note, setNote] = useState("");
  const state = currentState(c);
  const approved = isApprovalValid(c);
  return (
    <li className={styles.card} data-testid="candidate" data-status={status} data-state={state}>
      <div className={styles.badges}>
        <span className={`${styles.badge} ${statusBadge(status)}`} data-testid="review-status">{REVIEW_LABELS[status]}</span>
        <span className={styles.badge}>{LEAD_TYPE_LABELS[c.type]}</span>
        <span className={styles.badge}>{isNew ? "新着" : RECRUIT_LABELS[c.recruitStatus]}</span>
        <span className={styles.badge}>{HISTORY_LABELS[state]}</span>
        {approved && <span className={`${styles.badge} ${styles.badgeOk}`}>承認済み</span>}
      </div>
      <h3 className={styles.itemTitle}>{c.target}</h3>
      <p>{c.title}</p>
      <p className={styles.meta}>
        {c.targetKind === "public_request" ? "公開の依頼" : "法人・店舗"}／{c.region || "地域不明"}／{c.service || "サービス不明"}
      </p>
      <dl className={styles.evidenceList}>
        <dt>確認した事実</dt>
        <dd>{c.evidence || "（なし）"}</dd>
        <dt>需要の推定・提案の理由</dt>
        <dd>{c.hypothesis || "（なし）"}</dd>
        <dt>出典</dt>
        <dd>
          <a href={c.sourceUrl} target="_blank" rel="noopener noreferrer nofollow">{c.sourceUrl}</a>（掲載 {c.sourceDate ?? "不明"}・確認 {c.checkedDate ?? "不明"}・期限 {c.expiresOn ?? "不明"}）
        </dd>
        <dt>連絡の経路</dt>
        <dd>
          {CONTACT_LABELS[c.contactMethod]}
          {c.contactUrl && (
            <>
              ：<a href={c.contactUrl} target="_blank" rel="noopener noreferrer nofollow">{c.contactUrl}</a>
            </>
          )}
        </dd>
        <dt>未確認のこと</dt>
        <dd>{c.unknowns || "（記載なし）"}</dd>
      </dl>
      {reasons.length > 0 && (
        <ul className={styles.blockers} data-testid="reasons">
          {reasons.map((reason) => (
            <li key={reason}>{reason}</li>
          ))}
        </ul>
      )}
      <label className={styles.label}>
        初回の提案文（編集すると承認は取り消され、再審査になります）
        <textarea className={styles.input} rows={5} value={draft} onChange={(e) => setDraft(e.target.value)} data-testid="draft" />
      </label>
      <label className={styles.label}>
        連絡の経路
        <select className={styles.input} value={c.contactMethod} onChange={(e) => props.onEdit({ contactMethod: e.target.value as ContactMethod })}>
          {CONTACT_METHODS.map((m) => (
            <option key={m} value={m}>{CONTACT_LABELS[m]}</option>
          ))}
        </select>
      </label>
      <div className={styles.actions}>
        {draft !== c.draft && (
          <button type="button" className={styles.secondary} onClick={() => props.onEdit({ draft })} data-testid="save-draft">文面を保存</button>
        )}
        <button type="button" className={styles.primary} onClick={props.onApprove} disabled={props.approveLocked || status !== "ready" || approved || draft !== c.draft} data-testid="approve">
          文面と経路を承認
        </button>
        <button type="button" className={styles.secondary} onClick={props.onCopy} disabled={!approved} data-testid="copy">提案文をコピー</button>
        <button type="button" className={styles.linkButton} onClick={props.onDnc} disabled={state === "dnc"} data-testid="dnc">営業不要（DNC）にする</button>
      </div>
      <div className={styles.actions}>
        <select className={styles.input} value={next} onChange={(e) => setNext(e.target.value as HistoryState | "")} aria-label="手動の記録" data-testid="next">
          <option value="">手動の記録を選ぶ</option>
          {allowedNext(c)
            .filter((s) => s !== "dnc")
            .map((s) => (
              <option key={s} value={s}>{HISTORY_LABELS[s]}</option>
            ))}
        </select>
        <input className={styles.input} placeholder="メモ（任意）" maxLength={200} value={note} onChange={(e) => setNote(e.target.value)} />
        <button
          type="button"
          className={styles.secondary}
          disabled={!next}
          onClick={() => {
            if (next) props.onTransition(next, note);
            setNext("");
            setNote("");
          }}
          data-testid="record"
        >
          記録する
        </button>
      </div>
    </li>
  );
}
