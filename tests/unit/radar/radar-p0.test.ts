import { describe, expect, it } from "vitest";
import { exclusionsComplete, exclusionsFresh } from "@/lib/radar/exclusions-check";
import { emptyWorkspace } from "@/lib/radar/model";
import { parseCandidate } from "@/lib/radar/parse";
import { dncKeysToStore, sourceKey } from "@/lib/radar/review";
import { restoreWorkspace, serializeWorkspace } from "@/lib/radar/store";

// Review #oc3upc P0/P1: exclusion list completeness and freshness, storage
// restore and save rules. Fictional data only.

const NOW = new Date("2026-12-08T03:00:00Z");

function cand(over: Record<string, unknown> = {}) {
  const { candidate } = parseCandidate(
    {
      targetKind: "company",
      type: "partnership",
      recruitStatus: "ongoing",
      target: "株式会社サンプル工業",
      title: "協力会社募集",
      evidence: "公式で募集",
      hypothesis: "外注先を探している",
      sourceUrl: "https://sample-kogyo.example.co.jp/partner",
      sourceDate: "2026-12-01",
      checkedDate: "2026-12-07",
      contactUrl: "https://sample-kogyo.example.co.jp/contact",
      contactMethod: "official_form",
      draft: "はじめまして。",
      ...over,
    },
    0,
    NOW,
  );
  if (!candidate) throw new Error("fixture");
  return candidate;
}

describe("exclusion list completeness (fail closed)", () => {
  it("complete only when the rows read equal the table count under the limit", () => {
    expect(exclusionsComplete(120, 120, 5000).ok).toBe(true);
    expect(exclusionsComplete(0, 0, 5000).ok).toBe(true);
  });
  it("a server-side cap that returns fewer rows than exist is detected", () => {
    // e.g. the API returns at most 1,000 rows while 1,234 exist: rows.length never exceeds the limit
    const r = exclusionsComplete(1000, 1234, 5000);
    expect(r.ok).toBe(false);
    expect(!r.ok && r.reason).toContain("1000 / 1234");
  });
  it("unknown count, null rows, negative or over the limit all fail", () => {
    expect(exclusionsComplete(10, null, 5000).ok).toBe(false);
    expect(exclusionsComplete(null, 10, 5000).ok).toBe(false);
    expect(exclusionsComplete(0, -1, 5000).ok).toBe(false);
    expect(exclusionsComplete(5000, 5001, 5000).ok).toBe(false);
    // a null data treated as [] by the loader: 0 rows vs a non-zero count
    expect(exclusionsComplete(0, 3, 5000).ok).toBe(false);
  });
  it("freshness: missing, unparsable, too old or from the future is not fresh", () => {
    expect(exclusionsFresh("2026-12-08T02:50:00Z", NOW, 30)).toBe(true);
    expect(exclusionsFresh("2026-12-08T02:29:00Z", NOW, 30)).toBe(false);
    expect(exclusionsFresh(undefined, NOW, 30)).toBe(false);
    expect(exclusionsFresh("yesterday", NOW, 30)).toBe(false);
    expect(exclusionsFresh("2026-12-08T03:10:00Z", NOW, 30)).toBe(false);
  });
});

describe("store (P0-3 / P1)", () => {
  it("the profile is masked when saved or exported, not only on restore", () => {
    const ws = emptyWorkspace();
    ws.profile = { ...ws.profile, offer: "担当 taro@example.com まで", priceAndCapacity: "電話 090-1234-5678" };
    const s = serializeWorkspace(ws);
    expect(s).not.toContain("taro@example.com");
    expect(s).not.toContain("1234-5678");
  });
  it("aiClaims in stored data cannot overwrite the candidate's target or URLs", () => {
    const ws = emptyWorkspace();
    ws.candidates.push(cand());
    const t = JSON.parse(serializeWorkspace(ws));
    t.candidates[0].aiClaims = { ...t.candidates[0].aiClaims, target: "乗っ取り", sourceUrl: "https://evil.example.co.jp/", contactUrl: "https://evil.example.co.jp/" };
    const c = restoreWorkspace(JSON.stringify(t)).workspace.candidates[0];
    expect(c.target).toBe("株式会社サンプル工業");
    expect(c.sourceUrl).toBe("https://sample-kogyo.example.co.jp/partner");
    expect(c.contactUrl).toBe("https://sample-kogyo.example.co.jp/contact");
  });
  it("a history state that is not a plain string is rejected", () => {
    const ws = emptyWorkspace();
    ws.candidates.push(cand());
    const t = JSON.parse(serializeWorkspace(ws));
    t.candidates[0].history = [{ state: ["unreviewed"], at: NOW.toISOString(), note: "" }];
    expect(restoreWorkspace(JSON.stringify(t)).repaired).toBe(1);
  });
  it("the owner's check date survives restore only as a boolean with a date", () => {
    const ws = emptyWorkspace();
    ws.candidates.push({ ...cand(), checkedByOwner: true });
    const back = restoreWorkspace(serializeWorkspace(ws)).workspace.candidates[0];
    expect(back.checkedByOwner).toBe(true);
    const t = JSON.parse(serializeWorkspace(ws));
    t.candidates[0].checkedByOwner = "yes";
    expect(restoreWorkspace(JSON.stringify(t)).workspace.candidates[0].checkedByOwner).toBe(false);
  });
  it("a DNC key for a long public-request URL is stored and restored", () => {
    const long = `https://board.example.co.jp/req/${"a".repeat(1500)}`;
    const p = cand({ targetKind: "public_request", contactMethod: "platform_message", sourceUrl: long });
    const keys = dncKeysToStore(p);
    expect(keys[0]).toBe(sourceKey(long));
    const ws = emptyWorkspace();
    ws.dnc.push({ key: keys[0], label: "x", addedAt: NOW.toISOString() });
    expect(restoreWorkspace(serializeWorkspace(ws)).workspace.dnc).toHaveLength(1);
  });
});
