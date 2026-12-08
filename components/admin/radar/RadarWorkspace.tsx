"use client";

import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { exclusionsFresh } from "@/lib/radar/exclusions-check";
import styles from "@/components/admin/admin.module.css";
import radar from "@/components/admin/radar/radar.module.css";
import { buildResearchBrief } from "@/lib/radar/brief";
import { allowedNext, approve, contactGate, currentState, editCandidate, setHumanCheck, transition, updateFacts, type FactsPatch, type Outcome } from "@/lib/radar/history";
import {
  CHECK_STATES,
  CONTACT_METHODS,
  HISTORY_LABELS,
  LEAD_TYPE_LABELS,
  RECRUIT_LABELS,
  RECRUIT_STATUSES,
  RADAR_LIMITS,
  emptyWorkspace,
  type Candidate,
  type CheckState,
  type ContactMethod,
  type HistoryState,
  type RadarProfile,
  type RadarWorkspace,
  type RecruitStatus,
} from "@/lib/radar/model";
import { parseImport, safeText, sanitizeProfile } from "@/lib/radar/parse";
import { CHECK_LABELS, REVIEW_LABELS, approvalFingerprint, dncKeysToStore, isApprovalValid, profileKey, reviewCandidate, type Review, type ReviewContext, type ReviewStatus } from "@/lib/radar/review";
import { STORAGE_KEY, mergeImport, restoreWorkspace, serializeWorkspace, workspaceMetrics } from "@/lib/radar/store";

// Business Radar internal workspace (spec #z6s89a, review #le3x2l). Research
// only: there is no send action, no fetch, no crawler. Data stays in this
// browser (localStorage, not an authentication boundary) until a DB table is
// separately approved. Use it only on the owner's own device and login.

const CONTACT_LABELS: Record<ContactMethod, string> = {
  official_form: "公式の問い合わせフォーム",
  official_email: "公式に公開されたメール",
  official_phone: "公式に公開された電話",
  platform_message: "募集サイトのメッセージ（相手が指定した経路）",
  public_procurement: "公募・入札の正式な手続き",
  visit: "店舗への訪問",
  unknown: "未定",
};

const CHECK_STATE_LABELS: Record<CheckState, string> = { verified: "確認済み", unknown: "未確認", blocked: "不可" };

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

/**
 * Why saving and contact preparation are stopped for the whole workspace:
 * repair = stored data was damaged and repaired on load (owner must confirm);
 * otherTab = another tab changed the stored data (reload only);
 * saveFailed = the last save did not succeed (retried on the next change).
 */
type Lock = "repair" | "otherTab" | "saveFailed" | null;

const LOCK_REASONS: Record<Exclude<Lock, null>, string> = {
  repair: "保存データを修復して読み込みました。内容を確かめて「この内容で保存し直す」を押すまで、承認・コピー・連絡準備はできません",
  otherTab: "別のタブ・ウィンドウで保存データが変わりました。上書きを防ぐため止めています。ページを再読み込みしてください",
  saveFailed: "このブラウザに保存できていません。保存できるまで、承認・コピー・連絡準備はできません",
};

type WorkspaceProps = {
  externalDncKeys?: string[];
  dncUnavailable?: boolean;
  /** When the server read the existing exclusion list (ISO time). Missing or too old = not fresh. */
  dncCheckedAt?: string;
  now?: string;
};

const subscribeNothing = () => () => {};

/**
 * The stored workspace lives in this browser only, so nothing is rendered on
 * the server: the workspace mounts on the client and reads localStorage once
 * while it is created (no state set from an effect).
 */
export default function RadarWorkspace(props: WorkspaceProps) {
  const onClient = useSyncExternalStore(
    subscribeNothing,
    () => true,
    () => false,
  );
  if (!onClient) return <p className={styles.muted}>読み込み中…</p>;
  return <Workspace {...props} />;
}

function loadStored(): { raw: string | null; workspace: RadarWorkspace; lock: Lock; notice: string | null } {
  let raw: string | null = null;
  try {
    raw = window.localStorage.getItem(STORAGE_KEY);
  } catch {
    raw = null;
  }
  const r = restoreWorkspace(raw);
  const damaged = r.corrupt || r.dropped > 0 || r.repaired > 0;
  return {
    raw,
    workspace: r.workspace,
    lock: damaged ? "repair" : null,
    notice: damaged
      ? `${r.corrupt ? "保存データを読めませんでした（形式・版の違い）。" : ""}${r.dropped > 0 ? `${r.dropped} 件は形式が正しくないため読み込みませんでした。` : ""}${r.repaired > 0 ? `${r.repaired} 件は履歴が不正だったため未審査に戻しました。` : ""}元の保存データは上書きしていません。内容を確かめてから「この内容で保存し直す」を押してください。`
      : null,
  };
}

function Workspace({ externalDncKeys = NO_KEYS, dncUnavailable = false, dncCheckedAt, now: nowProp }: WorkspaceProps) {
  const clock = () => (nowProp ? new Date(nowProp) : new Date());
  const [boot] = useState(loadStored);
  const [ws, setWsState] = useState<RadarWorkspace>(boot.workspace);
  const [lock, setLock] = useState<Lock>(boot.lock);
  const loadedRaw = useRef<string | null>(boot.raw);
  const [confirmClear, setConfirmClear] = useState(false);
  const [notice, setNotice] = useState<string | null>(boot.notice);
  const [briefFocus, setBriefFocus] = useState<"customers" | "partners" | "both">("both");
  const [briefRegion, setBriefRegion] = useState("愛知県");
  const [briefKnown, setBriefKnown] = useState(false);
  const [brief, setBrief] = useState("");
  const [importText, setImportText] = useState("");
  const [filter, setFilter] = useState<ReviewStatus | "all">("all");
  const today = todayIso(clock());
  const pKey = profileKey(ws.profile);

  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key !== STORAGE_KEY && e.key !== null) return;
      setLock("otherTab");
      setNotice(`${LOCK_REASONS.otherTab}。`);
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  /** Save to this browser (from the event that changed the workspace). Stopped while repaired or changed in another tab. */
  function save(next: RadarWorkspace, currentLock: Lock) {
    if (currentLock === "repair" || currentLock === "otherTab") return;
    try {
      const s = serializeWorkspace(next);
      window.localStorage.setItem(STORAGE_KEY, s);
      loadedRaw.current = s;
      if (currentLock === "saveFailed") setLock(null);
    } catch {
      setLock("saveFailed");
      setNotice(`${LOCK_REASONS.saveFailed}（容量の上限など）。JSON の書き出しで控えを取ってください。`);
    }
  }

  /** Change the workspace and save it. */
  function setWs(next: RadarWorkspace | ((w: RadarWorkspace) => RadarWorkspace)) {
    const value = typeof next === "function" ? next(ws) : next;
    setWsState(value);
    save(value, lock);
  }

  const dncStale = !dncUnavailable && !exclusionsFresh(dncCheckedAt, clock(), RADAR_LIMITS.dncFreshMinutes);
  const makeCtx = (w: RadarWorkspace = ws): ReviewContext => ({
    today: todayIso(clock()),
    others: w.candidates,
    dnc: w.dnc,
    externalDncKeys,
    // Re-checked at each action: a list read too long ago counts as not available.
    dncUnavailable: dncUnavailable || !exclusionsFresh(dncCheckedAt, clock(), RADAR_LIMITS.dncFreshMinutes),
    profileKey: profileKey(w.profile),
    lockReason: lock ? LOCK_REASONS[lock] : null,
  });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const ctx = useMemo(() => makeCtx(), [today, ws, externalDncKeys, dncUnavailable, dncCheckedAt, lock]);
  const reviewed = useMemo(() => ws.candidates.map((c) => ({ c, r: reviewCandidate(c, ctx) })), [ws.candidates, ctx]);
  const metrics = useMemo(
    () => workspaceMetrics(ws, today, externalDncKeys, { dncUnavailable: ctx.dncUnavailable, profileKey: pKey, lockReason: ctx.lockReason }),
    [ws, today, externalDncKeys, ctx, pKey],
  );
  const visible = reviewed
    .filter(({ r }) => filter === "all" || r.status === filter)
    .sort((a, b) => (a.r.deadline ?? "9999").localeCompare(b.r.deadline ?? "9999"));

  /** Apply a change to one candidate, judged against the latest state (not a stale render). */
  function act(id: string, f: (c: Candidate, w: RadarWorkspace) => Outcome, ok: (c: Candidate) => string) {
    const cur = ws.candidates.find((x) => x.id === id);
    if (!cur) return;
    const out = f(cur, ws);
    if (!out.ok) {
      setNotice(out.error);
      return;
    }
    setWs((w) => ({ ...w, candidates: w.candidates.map((x) => (x.id === id ? out.candidate : x)) }));
    setNotice(ok(out.candidate));
  }

  function generateBrief() {
    const known = briefKnown ? ws.candidates.filter((c) => c.targetKind === "company").map((c) => c.target) : [];
    setBrief(buildResearchBrief({ profile: sanitizeProfile(ws.profile), focus: briefFocus, region: briefRegion, today, exclude: known }));
  }

  function runImport() {
    const now = clock();
    const result = parseImport(importText, now);
    if (result.fatal) {
      setNotice(`取り込めませんでした：${result.fatal}`);
      return;
    }
    const merged = mergeImport(ws.candidates, result.accepted, now);
    if (!merged.ok) {
      setNotice(`取り込めませんでした：${merged.error}`);
      return;
    }
    const next = { ...ws, candidates: merged.candidates };
    const c2 = makeCtx(next);
    const reviews = merged.candidates.filter((c) => result.accepted.some((a) => a.sourceUrl === c.sourceUrl)).map((c) => reviewCandidate(c, c2));
    const run = {
      at: now.toISOString(),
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
    setWs({ ...next, runs: [...ws.runs, run] });
    const rej = result.rejected.map((r) => `${r.index + 1}件目：${r.reasons.join("／")}`).join(" ");
    setNotice(
      `${merged.added} 件を追加、${merged.updated} 件を再取り込みで更新しました（どれも未審査。AI の「確認済み」は本人の確認になりません）。${result.rejected.length > 0 ? `取り込まなかったもの ${result.rejected.length} 件。${rej}` : ""}`,
    );
    setImportText("");
  }

  function addDnc(c: Candidate) {
    const keys = dncKeysToStore(c);
    const at = clock().toISOString();
    setWs((w) => ({
      ...w,
      dnc: [...w.dnc, ...keys.filter((k) => !w.dnc.some((d) => d.key === k)).map((key) => ({ key, label: safeText(c.target, 200), addedAt: at }))],
      candidates: w.candidates.map((x) => (x.id === c.id && currentState(x) !== "dnc" ? { ...x, approval: null, history: [...x.history, { state: "dnc" as HistoryState, at, note: "営業不要に登録" }] } : x)),
    }));
    setNotice(`「${c.target}」を営業不要（DNC）にしました。このブラウザの中だけの記録で、ほかの端末や既存の除外リストには反映されません。`);
  }

  async function copyText(text: string, what: string) {
    try {
      await navigator.clipboard.writeText(text);
      setNotice(`${what}をコピーしました。送信はこの画面からは行いません。`);
    } catch {
      setNotice("コピーできませんでした。テキストを選択してコピーしてください。");
    }
  }

  /** Copy the approved draft: re-checked here, at the moment of the click. */
  function copyDraft(id: string, unsaved: boolean) {
    const c = ws.candidates.find((x) => x.id === id);
    if (!c) return;
    const gate = contactGate(c, reviewCandidate(c, makeCtx()), { unsaved });
    if (!gate.ok) {
      setNotice(`コピーできません：${gate.reasons[0]}`);
      return;
    }
    void copyText(c.draft, "承認済みの提案文");
  }

  function exportJson() {
    try {
      const blob = new Blob([serializeWorkspace(ws)], { type: "application/json" });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = `business-radar-${today}.json`;
      a.click();
      URL.revokeObjectURL(a.href);
    } catch {
      setNotice("書き出せませんでした（容量の上限など）。");
    }
  }

  function clearData() {
    if (!confirmClear) {
      setConfirmClear(true);
      return;
    }
    setConfirmClear(false);
    let removed = false;
    try {
      window.localStorage.removeItem(STORAGE_KEY);
      removed = window.localStorage.getItem(STORAGE_KEY) === null;
    } catch {
      removed = false;
    }
    if (!removed) {
      setNotice("このブラウザのデータを消せませんでした。ブラウザの設定からサイトのデータを消してください。");
      return;
    }
    loadedRaw.current = null;
    setWsState(emptyWorkspace());
    setLock(null);
    setNotice("このブラウザの Business Radar のデータを消しました。");
  }

  /** Re-save after a repair: only if nothing else changed the stored data since it was loaded. */
  function resave() {
    let current: string | null = null;
    try {
      current = window.localStorage.getItem(STORAGE_KEY);
    } catch {
      current = null;
    }
    if (current !== loadedRaw.current) {
      setLock("otherTab");
      setNotice(`${LOCK_REASONS.otherTab}。`);
      return;
    }
    setLock(null);
    save(ws, null);
    setNotice("いまの内容で保存し直しました。");
  }

  return (
    <div className={radar.wrap} data-testid="radar">
      <h1 className={styles.h1}>Business Radar（社内の営業先発掘）</h1>
      <p className={styles.muted}>
        調査・審査・連絡準備の記録だけを行う画面です。この画面から検索・送信・自動巡回はしません。データはこのブラウザだけに保存されます（ログインの境界ではありません。本人の端末だけで使ってください）。
      </p>
      {dncUnavailable && (
        <p className={styles.error} role="alert" data-testid="dnc-unavailable">
          既存の除外リストを最後まで確認できないため、承認・コピー・連絡準備はできません。
        </p>
      )}
      {notice && (
        <p className={styles.warn} role="status" data-testid="notice">
          {notice}
        </p>
      )}
      {dncStale && (
        <p className={styles.error} role="alert" data-testid="dnc-stale">
          除外リストを読み込んでから {RADAR_LIMITS.dncFreshMinutes} 分以上たちました。承認・コピー・連絡準備の前に、ページを再読み込みして最新の除外リストを読み直してください。
        </p>
      )}
      {lock && (
        <div className={styles.actions} data-testid="lock" data-lock={lock}>
          <span className={styles.muted}>{LOCK_REASONS[lock]}</span>
          {lock === "repair" && (
            <button type="button" className={styles.secondary} onClick={resave} data-testid="resave">
              この内容で保存し直す
            </button>
          )}
          {(lock === "otherTab" || dncStale) && (
            <button type="button" className={styles.secondary} onClick={() => window.location.reload()} data-testid="reload">
              再読み込みする
            </button>
          )}
        </div>
      )}
      {!lock && (dncStale || dncUnavailable) && (
        <div className={styles.actions}>
          <button type="button" className={styles.secondary} onClick={() => window.location.reload()} data-testid="reload">
            再読み込みして除外リストを読み直す
          </button>
        </div>
      )}

      <section className={styles.card} aria-labelledby="radar-profile">
        <h2 id="radar-profile" className={styles.h2}>1. 事業者プロフィール</h2>
        <p className={styles.muted}>提供するもの・地域・希望する相手を変えると、各候補の「自社との適合」は確認し直しになります。</p>
        <div className={styles.form}>
          {PROFILE_FIELDS.map(([key, label]) => (
            <label key={key} className={styles.label}>
              {label}
              <textarea
                className={styles.input}
                rows={2}
                maxLength={2000}
                value={ws.profile[key] as string}
                onChange={(e) => setWs((w) => ({ ...w, profile: { ...w.profile, [key]: e.target.value } }))}
                data-testid={`profile-${key}`}
              />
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
          <label className={styles.label}>
            <input type="checkbox" checked={briefKnown} onChange={(e) => setBriefKnown(e.target.checked)} data-testid="brief-known" /> 取り込み済みの法人名（最大 50 件）を「返さない相手」として依頼文に入れる（外部の AI に渡ります。公開の依頼・DNC の理由・メモは入れません）
          </label>
          <div className={styles.actions}>
            <button type="button" className={styles.secondary} onClick={generateBrief} data-testid="make-brief">依頼文を作る</button>
            {brief && <button type="button" className={styles.secondary} onClick={() => copyText(brief, "依頼文")}>依頼文をコピー</button>}
          </div>
          {brief && <textarea className={styles.input} rows={10} readOnly value={brief} data-testid="brief" aria-label="調査の依頼文" />}
        </div>
      </section>

      <section className={styles.card} aria-labelledby="radar-import">
        <h2 id="radar-import" className={styles.h2}>3. 調査結果（JSON）を取り込む</h2>
        <p className={styles.muted}>
          1 回 10 件まで。取り込んだ候補はすべて「未審査」です。AI が書いた「確認済み」は参考として表示するだけで、本人が出典を見て確認するまで連絡準備にはなりません。同じ募集を取り込み直すと、連絡前の候補は情報が更新されます。
        </p>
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
              // A new key when the saved draft / route changes resets the card's local inputs to the saved values.
              key={`${c.id}-${approvalFingerprint(c)}`}
              c={c}
              review={r}
              today={today}
              fitStale={c.fit === "verified" && c.fitProfileKey !== pKey}
              onEdit={(patch) => act(c.id, (x) => editCandidate(x, patch, clock()), () => "保存しました。承認が必要な場合はもう一度審査・承認してください。")}
              onCheck={(field, state, reason) => act(c.id, (x, w) => setHumanCheck(x, field, state, reason, clock(), profileKey(w.profile)), () => `${CHECK_LABELS[field]}の確認を保存しました。`)}
              onFacts={(patch) => act(c.id, (x) => updateFacts(x, patch, clock()), () => "候補の情報を更新しました（承認は取り消し、再審査になります）。")}
              onApprove={(unsaved) => act(c.id, (x, w) => approve(x, reviewCandidate(x, makeCtx(w)), clock(), { unsaved }), (x) => `「${x.target}」の文面と経路を承認しました。`)}
              onTransition={(to, note, unsaved) =>
                act(
                  c.id,
                  (x, w) => transition(x, to, clock(), note, makeCtx(w), { unsaved }),
                  (x) => `「${x.target}」を「${HISTORY_LABELS[to]}」にしました（記録のみ。送信はしていません）。${x.history[x.history.length - 1]?.note.startsWith("事後記録") ? "いまは連絡の条件を満たしていないため、事後記録として残しました。" : ""}`,
                )
              }
              onDnc={() => addDnc(c)}
              onCopy={(unsaved) => copyDraft(c.id, unsaved)}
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
        <p className={styles.muted}>取り込み {ws.runs.length} 回。調査・検品の時間と実費の入力欄はまだありません（書き出した JSON に追記して計測します）。</p>
        <div className={styles.actions}>
          <button type="button" className={styles.secondary} onClick={exportJson}>JSON を書き出す</button>
          <button type="button" className={styles.linkButton} onClick={clearData} data-testid="clear">
            {confirmClear ? "本当に消す（元に戻せません）" : "このブラウザのデータを消す"}
          </button>
        </div>
      </section>
    </div>
  );
}

function CandidateCard(props: {
  c: Candidate;
  review: Review;
  today: string;
  fitStale: boolean;
  onEdit: (patch: { draft?: string; contactUrl?: string | null; contactMethod?: ContactMethod }) => void;
  onCheck: (field: "usePermission" | "fit" | "contactPermission", state: CheckState, reason: string) => void;
  onFacts: (patch: FactsPatch) => void;
  onApprove: (unsaved: boolean) => void;
  onTransition: (to: HistoryState, note: string, unsaved: boolean) => void;
  onDnc: () => void;
  onCopy: (unsaved: boolean) => void;
}) {
  const { c, review, today } = props;
  const [draft, setDraft] = useState(c.draft);
  const [contactUrl, setContactUrl] = useState(c.contactUrl ?? "");
  const [next, setNext] = useState<HistoryState | "">("");
  const [note, setNote] = useState("");
  // Unsaved edits in the child forms (owner checks, facts), reported by the children.
  const [dirtyParts, setDirtyParts] = useState<Record<string, boolean>>({});
  const markDirty = useMemo(() => (part: string, dirty: boolean) => setDirtyParts((d) => (d[part] === dirty ? d : { ...d, [part]: dirty })), []);
  const state = currentState(c);
  const approved = isApprovalValid(c);
  const draftDirty = draft !== c.draft;
  const urlDirty = contactUrl !== (c.contactUrl ?? "");
  const unsaved = draftDirty || urlDirty || Object.values(dirtyParts).some(Boolean);
  const gate = contactGate(c, review, { unsaved });
  return (
    <li className={styles.card} data-testid="candidate" data-status={review.status} data-state={state}>
      <div className={styles.badges}>
        <span className={`${styles.badge} ${statusBadge(review.status)}`} data-testid="review-status">{REVIEW_LABELS[review.status]}</span>
        <span className={styles.badge}>{LEAD_TYPE_LABELS[c.type]}</span>
        <span className={styles.badge}>{review.isNew ? "新着" : RECRUIT_LABELS[c.recruitStatus]}</span>
        <span className={styles.badge}>{HISTORY_LABELS[state]}</span>
        {approved && <span className={`${styles.badge} ${styles.badgeOk}`}>承認済み</span>}
      </div>
      <h3 className={styles.itemTitle}>{c.target}</h3>
      {c.targetKind === "company" && <p>{c.title}</p>}
      <p className={styles.meta}>
        {c.targetKind === "public_request" ? "公開の依頼" : "法人・店舗"}／{c.region || "地域不明"}／{c.service || "サービス不明"}
      </p>
      <dl className={styles.evidenceList}>
        <dt>確認した事実</dt>
        <dd>{c.evidence || "（なし）"}</dd>
        <dt>需要の推定・提案の理由</dt>
        <dd>{c.hypothesis || "（なし）"}</dd>
        <dt>出典（開く前に URL を確かめてください）</dt>
        <dd>
          <a href={c.sourceUrl} target="_blank" rel="noopener noreferrer nofollow">{c.sourceUrl}</a>（掲載 {c.sourceDate ?? "不明"}・確認 {c.checkedDate ?? "不明"}・期限 {c.expiresOn ?? "不明"}）
        </dd>
        <dt>未確認のこと</dt>
        <dd>{c.unknowns || "（記載なし）"}</dd>
      </dl>
      {review.reasons.length > 0 && (
        <ul className={styles.blockers} data-testid="reasons">
          {review.reasons.map((reason) => (
            <li key={reason}>{reason}</li>
          ))}
        </ul>
      )}

      <fieldset className={styles.form} data-testid="checks">
        <legend>本人の確認（出典を開いて確かめた結果。AI の申告は参考）</legend>
        {(["usePermission", "fit", "contactPermission"] as const).map((field) => (
          <HumanCheck
            key={`${field}-${c[field]}-${c.reasons[field]}-${c.fitProfileKey}`}
            c={c}
            field={field}
            stale={field === "fit" && props.fitStale}
            part={`check-${field}`}
            markDirty={markDirty}
            onSave={(s, r) => props.onCheck(field, s, r)}
          />
        ))}
      </fieldset>

      <details data-testid="facts">
        <summary>候補の情報を再確認・更新する</summary>
        <FactsEditor
          key={JSON.stringify([c.checkedDate, c.sourceDate, c.expiresOn, c.recruitStatus, c.evidence, c.hypothesis])}
          c={c}
          today={today}
          markDirty={markDirty}
          onSave={props.onFacts}
        />
      </details>

      <label className={styles.label}>
        初回の提案文（編集すると承認は取り消され、再審査になります）
        <textarea className={styles.input} rows={5} maxLength={1500} value={draft} onChange={(e) => setDraft(e.target.value)} data-testid="draft" />
      </label>
      <label className={styles.label}>
        連絡の経路（変えると「連絡してよいか」は未確認に戻ります）
        <select className={styles.input} value={c.contactMethod} onChange={(e) => props.onEdit({ contactMethod: e.target.value as ContactMethod })} data-testid="method">
          {CONTACT_METHODS.map((m) => (
            <option key={m} value={m}>{CONTACT_LABELS[m]}</option>
          ))}
        </select>
      </label>
      <label className={styles.label}>
        連絡先のページ（公式の窓口・募集ページの URL）
        <input className={styles.input} value={contactUrl} maxLength={2048} onChange={(e) => setContactUrl(e.target.value)} data-testid="contact-url" />
      </label>
      <div className={styles.actions}>
        {urlDirty && (
          <button type="button" className={styles.secondary} onClick={() => props.onEdit({ contactUrl })} data-testid="save-url">連絡先の URL を保存</button>
        )}
        {draftDirty && (
          <button type="button" className={styles.secondary} onClick={() => props.onEdit({ draft })} data-testid="save-draft">文面を保存</button>
        )}
        <button type="button" className={styles.primary} onClick={() => props.onApprove(unsaved)} disabled={review.status !== "ready" || approved || unsaved} data-testid="approve">
          文面と経路を承認
        </button>
        <button type="button" className={styles.secondary} onClick={() => props.onCopy(unsaved)} disabled={!gate.ok} title={gate.reasons[0]} data-testid="copy">
          提案文をコピー
        </button>
        <button type="button" className={styles.linkButton} onClick={props.onDnc} disabled={state === "dnc"} data-testid="dnc">営業不要（DNC）にする</button>
      </div>
      {unsaved && (
        <p className={styles.warn} data-testid="unsaved">保存していない変更があります。承認・コピー・連絡準備は、保存するか元に戻すまでできません。</p>
      )}
      {!gate.ok && approved && <p className={styles.muted} data-testid="copy-blocked">コピーできない理由：{gate.reasons[0]}</p>}
      {approved && (
        <details data-testid="approved-content">
          <summary>承認した内容（コピー・連絡に使うのはこの保存済みの内容だけ）</summary>
          <p className={styles.meta}>
            経路：{CONTACT_LABELS[c.contactMethod]}
            {c.contactUrl ? `（${c.contactUrl}）` : ""}
          </p>
          <pre className={styles.meta} data-testid="approved-draft">{c.draft}</pre>
        </details>
      )}
      <div className={styles.actions}>
        <select className={styles.input} value={next} onChange={(e) => setNext(e.target.value as HistoryState | "")} aria-label="手動の記録" data-testid="next">
          <option value="">手動の記録を選ぶ</option>
          {allowedNext(c)
            .filter((s) => s !== "dnc")
            .map((s) => (
              <option key={s} value={s}>{HISTORY_LABELS[s]}</option>
            ))}
        </select>
        <input className={styles.input} placeholder="メモ（任意。連絡先・個人名は書かない）" maxLength={200} value={note} onChange={(e) => setNote(e.target.value)} />
        <button
          type="button"
          className={styles.secondary}
          disabled={!next}
          onClick={() => {
            if (next) props.onTransition(next, note, unsaved);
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

function HumanCheck({
  c,
  field,
  stale,
  part,
  markDirty,
  onSave,
}: {
  c: Candidate;
  field: "usePermission" | "fit" | "contactPermission";
  /** The fit check was made against another profile: saving the same answer again re-confirms it. */
  stale: boolean;
  part: string;
  markDirty: (part: string, dirty: boolean) => void;
  onSave: (s: CheckState, reason: string) => void;
}) {
  const [state, setState] = useState<CheckState>(c[field]);
  const [reason, setReason] = useState(c.reasons[field]);
  const ai = c.aiClaims[field];
  const dirty = state !== c[field] || reason !== c.reasons[field];
  useEffect(() => {
    markDirty(part, dirty);
  }, [dirty, part, markDirty]);
  useEffect(() => () => markDirty(part, false), [part, markDirty]);
  return (
    <div className={styles.actions} data-testid={`check-${field}`}>
      <span>
        {CHECK_LABELS[field]}（AI の申告：{CHECK_STATE_LABELS[ai]}
        {c.aiClaims.reasons[field] ? `・${c.aiClaims.reasons[field]}` : ""}）
      </span>
      <select className={styles.input} value={state} onChange={(e) => setState(e.target.value as CheckState)} aria-label={`${CHECK_LABELS[field]}の本人確認`} data-testid={`check-${field}-state`}>
        {CHECK_STATES.map((s) => (
          <option key={s} value={s}>{CHECK_STATE_LABELS[s]}</option>
        ))}
      </select>
      <input className={styles.input} placeholder="根拠（何を見て判断したか）" maxLength={200} value={reason} onChange={(e) => setReason(e.target.value)} data-testid={`check-${field}-reason`} />
      <button type="button" className={styles.secondary} onClick={() => onSave(state, reason)} disabled={!dirty && !stale} data-testid={`check-${field}-save`}>
        {stale && !dirty ? "いまのプロフィールで確認し直す" : "確認を保存"}
      </button>
    </div>
  );
}

function FactsEditor({ c, today, markDirty, onSave }: { c: Candidate; today: string; markDirty: (part: string, dirty: boolean) => void; onSave: (patch: FactsPatch) => void }) {
  const [checkedDate, setCheckedDate] = useState(c.checkedDate ?? "");
  const [sourceDate, setSourceDate] = useState(c.sourceDate ?? "");
  const [expiresOn, setExpiresOn] = useState(c.expiresOn ?? "");
  const [recruitStatus, setRecruitStatus] = useState<RecruitStatus>(c.recruitStatus);
  const [evidence, setEvidence] = useState(c.evidence);
  const [hypothesis, setHypothesis] = useState(c.hypothesis);
  const dirty =
    checkedDate !== (c.checkedDate ?? "") ||
    sourceDate !== (c.sourceDate ?? "") ||
    expiresOn !== (c.expiresOn ?? "") ||
    recruitStatus !== c.recruitStatus ||
    evidence !== c.evidence ||
    hypothesis !== c.hypothesis;
  useEffect(() => {
    markDirty("facts", dirty);
  }, [dirty, markDirty]);
  useEffect(() => () => markDirty("facts", false), [markDirty]);
  return (
    <div className={styles.form} data-testid="facts-form" data-dirty={dirty ? "1" : "0"}>
      <label className={styles.label}>
        確認日
        <input className={styles.input} value={checkedDate} placeholder="YYYY-MM-DD" onChange={(e) => setCheckedDate(e.target.value)} data-testid="fact-checked" />
      </label>
      <button type="button" className={styles.secondary} onClick={() => setCheckedDate(today)} data-testid="fact-today">今日確認した</button>
      <label className={styles.label}>
        掲載日
        <input className={styles.input} value={sourceDate} placeholder="YYYY-MM-DD" onChange={(e) => setSourceDate(e.target.value)} data-testid="fact-source" />
      </label>
      <label className={styles.label}>
        期限
        <input className={styles.input} value={expiresOn} placeholder="YYYY-MM-DD" onChange={(e) => setExpiresOn(e.target.value)} data-testid="fact-expires" />
      </label>
      <label className={styles.label}>
        募集の状況
        <select className={styles.input} value={recruitStatus} onChange={(e) => setRecruitStatus(e.target.value as RecruitStatus)} data-testid="fact-recruit">
          {RECRUIT_STATUSES.map((s) => (
            <option key={s} value={s}>{RECRUIT_LABELS[s]}</option>
          ))}
        </select>
      </label>
      <label className={styles.label}>
        確認した事実
        <textarea className={styles.input} rows={3} maxLength={2000} value={evidence} onChange={(e) => setEvidence(e.target.value)} data-testid="fact-evidence" />
      </label>
      <label className={styles.label}>
        提案の理由
        <textarea className={styles.input} rows={3} maxLength={2000} value={hypothesis} onChange={(e) => setHypothesis(e.target.value)} data-testid="fact-hypothesis" />
      </label>
      <button
        type="button"
        className={styles.secondary}
        onClick={() => onSave({ checkedDate, sourceDate, expiresOn, recruitStatus, evidence, hypothesis })}
        data-testid="fact-save"
      >
        更新を保存（承認は取り消し）
      </button>
    </div>
  );
}
