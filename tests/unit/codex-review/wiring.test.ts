import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";

// Crosswalk task #ht9cb3 (Codex reviewer prototype): the guardian wires gateway <-> Codex end to end — keys through
// pipes, a socketpair, both payloads sealed under the same lock hold. T0 only: fake keys (canaries), a mock
// Crosswalk on 127.0.0.1, a fake Codex. The canary must appear nowhere a Codex tool command could read it.
const DIR = join(__dirname, "../../../scripts/codex-review");
const SUP = join(__dirname, "../../support/codex-review");
const PY = "/usr/bin/python3";
const roots: string[] = [];
const kids: ChildProcess[] = [];
afterAll(() => {
  kids.forEach((k) => k.kill("SIGKILL"));
  roots.forEach((r) => rmSync(r, { recursive: true, force: true }));
});

describe("guardian + gateway + relay wiring (fake Codex, mock Crosswalk)", { timeout: 60_000 }, () => {
  it("runs the review end to end; no key reaches Codex's side; the locks cover the gateway too", async () => {
    const root = mkdtempSync(join(tmpdir(), "sr-wiring-"));
    roots.push(root);
    for (const d of ["var", "var/lib", "var/lib/sr-imagefirst-autostart", "var/lib/sr-design-cycle", "var/lib/sr-codex-review", "creds"]) mkdirSync(join(root, d), { mode: 0o700 });
    const canaryRo = `cwa_CANARYRO${Math.random().toString(36).slice(2).padEnd(12, "x")}`;
    const canaryOut = `cwa_CANARYOUT${Math.random().toString(36).slice(2).padEnd(12, "y")}`;
    writeFileSync(join(root, "creds/cw-ro"), canaryRo, { mode: 0o600 });
    writeFileSync(join(root, "creds/cw-out"), canaryOut, { mode: 0o600 });
    writeFileSync(join(root, "canary"), canaryRo, { mode: 0o600 });

    const log = join(root, "mock.log");
    const mock = spawn(PY, ["-I", join(SUP, "mock_crosswalk.py"), log, log + ".port"], { stdio: "ignore" });
    kids.push(mock);
    for (let i = 0; i < 200 && !existsSync(log + ".port"); i++) await new Promise((r) => setTimeout(r, 25));
    const port = Number(readFileSync(log + ".port", "utf8"));

    const gwCfg = join(root, "gateway.json");
    writeFileSync(gwCfg, JSON.stringify({ run_id: "run-wire-0001", read_room: "secondrootdev", out_room: "secondrootdev-review", task_id: "mohaix", allowed_files: ["spec.md"], agent: "Codex", upstream: `http://127.0.0.1:${port}`, test_upstream: true, max_calls: 10, call_timeout_sec: 5 }), { mode: 0o600 });
    const report = join(root, "report.json");
    const lib = join(root, "var/lib");
    const spec = {
      run_id: "run-wire-0001",
      mode: "test",
      owner_uid: process.getuid!(),
      locks: [{ path: join(lib, "sr-codex-review/run.lock") }, { path: join(lib, "sr-imagefirst-autostart/autostart.lock") }, { path: join(lib, "sr-design-cycle/cycle.lock"), if_dir_exists: true }],
      marker: join(lib, "sr-codex-review/active"),
      payloads: [
        { name: "gateway", argv: [PY, "-I", join(DIR, "gateway.py"), "--config", gwCfg, "--conn-fd", "{conn_fd}", "--key-ro-fd", "{key_ro_fd}", "--key-out-fd", "{key_out_fd}"] },
        { name: "codex", primary: true, argv: [PY, "-I", join(SUP, "fake_codex.py"), report, "{codex_fd}", join(root, "canary")] },
      ],
      wiring: { gateway: "gateway", codex: "codex", credentials: { ro: "cw-ro", out: "cw-out" } },
      test_credentials_dir: join(root, "creds"),
      seal: join(DIR, "seal_exec.py"),
      python: PY,
      run_timeout_sec: 30,
      drain_sec: 2,
      test_fdstore: join(root, "holder.sock"),
    };
    writeFileSync(join(root, "spec.json"), JSON.stringify(spec), { mode: 0o600 });
    const r = spawnSync(PY, ["-I", join(SUP, "holder.py"), join(root, "holder.sock"), join(root, "holder.status"), "--", PY, "-I", join(DIR, "guardian.py"), join(root, "spec.json")], { encoding: "utf8", timeout: 60_000, env: { NODE_ENV: "test", PATH: "/usr/bin:/bin" } });
    expect(r.status, r.stderr).toBe(0);
    // the gateway ends when the relay closes; it may finish before or after the fake Codex (then PRIMARY_DONE
    // stops it): either order is a clean run
    expect(r.stderr).toContain("PAYLOAD_EXITED codex");
    expect(r.stderr).toMatch(/PRIMARY_DONE|PAYLOAD_EXITED gateway/);
    expect(r.stderr).toContain("RELEASED");

    const rep = JSON.parse(readFileSync(report, "utf8"));
    expect(rep.tools).toEqual(["cw_read_charter", "cw_read_file", "cw_read_task", "cw_post_result"]);
    expect(rep.charter_ok).toBe(true);
    expect(rep.post_ok).toBe(true);
    expect(rep.canary_found_in).toEqual([]);

    // the gateway used the right key for each call; nothing else saw a key
    const calls = readFileSync(log, "utf8").trim().split("\n").map((l) => JSON.parse(l));
    expect(calls.map((c: { path: string; auth: string }) => [c.path, c.auth])).toEqual([
      ["/v1/read", `Bearer ${canaryRo}`],
      ["/v1/post", `Bearer ${canaryOut}`],
    ]);
    const visible = [r.stderr, r.stdout, readFileSync(join(root, "holder.status"), "utf8")].join("\n");
    expect(visible).not.toContain("CANARY");
    expect(existsSync(spec.marker)).toBe(false);
    // every lock was released after the run: a worker can take them
    const probe = spawnSync(PY, ["-I", join(SUP, "worker_probe.py"), "once", spec.locks[1]!.path, spec.locks[2]!.path], { encoding: "utf8" });
    expect(probe.stdout.trim()).toBe("GOT");
    expect(readdirSync(join(lib, "sr-codex-review"))).toEqual(["run.lock"]);
  });
});
