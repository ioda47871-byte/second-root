import { spawnSync } from "node:child_process";
import { mkdtempSync, realpathSync, rmSync, symlinkSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { exportDelivery } from "@/experiments/pages-cms/export-delivery";
import { writeSyntheticDesign } from "./synthetic-design";

// PR #396 review M1: the delivered repository's OWN test suite (delivery-template/tests/template.test.mjs, node --test)
// must pass on every shape of export — the default (Pages CMS) and the opted-in Sveltia one. It runs here with Second
// Root's installed sharp / tsx / zod (the delivery repository pins its own; the suite needs no network) against synthetic
// design pictures. Slow (each run builds synthetic 12 MP and 48 MP photos).

const temps: string[] = [];
const tmp = () => {
  const d = realpathSync(mkdtempSync(join(tmpdir(), "sr-pcms-suite-")));
  temps.push(d);
  return d;
};
afterAll(() => {
  for (const d of temps) rmSync(d, { recursive: true, force: true });
});
const REPO = join(__dirname, "../../..");
// the node_modules folder that holds the suite's dependencies (one folder in CI; here the checkout's)
const NODE_MODULES = dirname(dirname(createRequire(join(REPO, "package.json")).resolve("zod")));

// DEV-380 F3 (2026-12-10): every trade's export, not only the car shop's — the bakery's and café's runs failed six of
// eight tests on content/works and nothing ran them. The count is exact: a test silently removed (or a trade's
// scenarios skipped) changes it.
const SUITE_TESTS = 11;
const PASSED = { status: 0, tests: SUITE_TESTS, pass: SUITE_TESTS, fail: 0, skipped: 0, todo: 0, cancelled: 0, failed: [] };

function runSuite(sveltia?: { repo: string; branch: string }, site?: "bakery" | "cafe") {
  const base = tmp();
  const design = join(base, "design");
  writeSyntheticDesign(design);
  const out = join(base, "repo");
  return exportDelivery({ outDir: out, ...(site ? { site, designDir: join(base, "no-such-folder") } : { designDir: design, testOnlyDesignRecordDir: design }), ...(sveltia ? { sveltia } : {}) }).then(() => {
    symlinkSync(NODE_MODULES, join(out, "node_modules"), "dir");
    const r = spawnSync(process.execPath, ["--test", "tests/template.test.mjs"], { cwd: out, encoding: "utf8", timeout: 400_000, maxBuffer: 16 * 1024 * 1024 });
    // every count node --test prints, exactly (review #hwb26g T1: a skipped, todo or cancelled test is not a pass)
    const n = (what: string) => Number(new RegExp(`^# ${what} (\\d+)$`, "m").exec(r.stdout)?.[1] ?? -1);
    const failed = [...r.stdout.matchAll(/^not ok \d+ - (.*)$/gm)].map((m) => m[1]);
    return { status: r.status, tests: n("tests"), pass: n("pass"), fail: n("fail"), skipped: n("skipped"), todo: n("todo"), cancelled: n("cancelled"), failed };
  });
}

describe("the delivery repository's own tests pass on every export", () => {
  it("the dependencies the suite needs resolve from the checkout (sharp, tsx, zod)", () => {
    const req = createRequire(join(NODE_MODULES, "x.js"));
    for (const m of ["sharp", "tsx/esm/api", "zod"]) expect(() => req.resolve(m), m).not.toThrow();
  });

  it("the default export (Pages CMS only)", async () => {
    expect(await runSuite()).toEqual(PASSED);
  }, 420_000);

  it("the opted-in export (Pages CMS and the Sveltia admin page)", async () => {
    expect(await runSuite({ repo: "sr-cms-trial/sr-cms-trial-autocare", branch: "main" })).toEqual(PASSED);
  }, 420_000);

  it("the bakery's export", async () => {
    expect(await runSuite(undefined, "bakery")).toEqual(PASSED);
  }, 420_000);

  it("the café's export", async () => {
    expect(await runSuite(undefined, "cafe")).toEqual(PASSED);
  }, 420_000);
});
