import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";

// Static guards: the page is admin-gated before anything else, and the radar
// code never talks to the network or a send path.
const root = process.cwd();
const read = (p: string) => fs.readFileSync(path.join(root, p), "utf8");
const files = ["lib/radar/model.ts", "lib/radar/parse.ts", "lib/radar/review.ts", "lib/radar/history.ts", "lib/radar/brief.ts", "lib/radar/store.ts", "lib/radar/exclusions-check.ts","components/admin/radar/RadarWorkspace.tsx", "app/admin/sales/radar/page.tsx"];

describe("radar guards", () => {
  it("page awaits requireAdminPage first", () => {
    const src = read("app/admin/sales/radar/page.tsx");
    const body = src.slice(src.indexOf("export default async function"));
    expect(body.split("\n")[1].trim()).toBe("await requireAdminPage();");
  });
  it("no network, send or write paths in radar code", () => {
    for (const f of files) {
      const src = read(f);
      expect(src, f).not.toMatch(/\bfetch\(|XMLHttpRequest|sendBeacon|WebSocket|mailto:|server-only|"use server"|\.insert\(|\.update\(|\.upsert\(|\.delete\(/);
      expect(src, f).not.toMatch(/lib\/sales\/(send|evidence)|lib\/admin\/(initial-send|followup)/);
    }
  });
});
