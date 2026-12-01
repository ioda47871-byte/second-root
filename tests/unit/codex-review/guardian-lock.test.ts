import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";

// Crosswalk task #ht9cb3 (Codex reviewer prototype, R-01): the worker locks are held for at least as long as any
// payload process lives, without changing the worker. T0 only: dummy lock files in a temp directory, a fake
// payload, a stand-in for the systemd fd store (holder.py) and a dummy worker that opens the locks exactly as
// imagefirst-pilot.sh does. Nothing here touches /var/lib, a real worker lock, systemd, a network or Codex.
const DIR = join(__dirname, "../../../scripts/codex-review");
const SUP = join(__dirname, "../../support/codex-review");
const PY = "/usr/bin/python3";
const roots: string[] = [];
const kids: ChildProcess[] = [];
afterAll(() => {
  kids.forEach((k) => k.exitCode === null && k.kill("SIGKILL"));
  roots.forEach((r) => rmSync(r, { recursive: true, force: true }));
});

type Opts = { mode?: string; secs?: number; seal?: boolean; fdstore?: boolean; timeout?: number; drain?: number; cycleDir?: boolean };

const setup = (o: Opts = {}) => {
  const root = mkdtempSync(join(tmpdir(), "sr-guardian-"));
  roots.push(root);
  const auto = join(root, "var/lib/sr-imagefirst-autostart");
  const cycle = join(root, "var/lib/sr-design-cycle");
  const own = join(root, "var/lib/sr-codex-review");
  for (const d of [join(root, "var"), join(root, "var/lib"), auto, own]) mkdirSync(d, { mode: 0o700 });
  if (o.cycleDir !== false) mkdirSync(cycle, { mode: 0o700 });
  const pids = join(root, "pids");
  mkdirSync(pids);
  const spec = {
    run_id: "test-run-0001",
    mode: "test",
    owner_uid: process.getuid!(),
    locks: [{ path: join(own, "run.lock") }, { path: join(auto, "autostart.lock") }, { path: join(cycle, "cycle.lock"), if_dir_exists: true }],
    marker: join(own, "active"),
    payloads: [{ name: "codex", primary: true, seal: o.seal !== false, argv: [PY, "-I", join(SUP, "fake_payload.py"), pids, o.mode ?? "sleep", String(o.secs ?? 1)] }],
    seal: join(DIR, "seal_exec.py"),
    python: PY,
    run_timeout_sec: o.timeout ?? 30,
    drain_sec: o.drain ?? 2,
    ...(o.fdstore === false ? {} : { test_fdstore: join(root, "holder.sock") }),
  };
  const specPath = join(root, "spec.json");
  writeFileSync(specPath, JSON.stringify(spec), { mode: 0o600 });
  return { root, auto: join(auto, "autostart.lock"), cycle: join(cycle, "cycle.lock"), run: join(own, "run.lock"), marker: join(own, "active"), pids, specPath, status: join(root, "holder.status"), sock: join(root, "holder.sock"), spec };
};
type Env = ReturnType<typeof setup>;

const guardianArgv = (e: Env) => [PY, "-I", join(DIR, "guardian.py"), e.specPath];
const launch = (e: Env, extraEnv: Record<string, string> = {}): ChildProcess => {
  const argv = e.spec.test_fdstore ? [PY, "-I", join(SUP, "holder.py"), e.sock, e.status, "--", ...guardianArgv(e)] : guardianArgv(e);
  const k = spawn(argv[0]!, argv.slice(1), { stdio: ["ignore", "pipe", "pipe"], env: { NODE_ENV: "test", PATH: "/usr/bin:/bin", ...extraEnv } });
  kids.push(k);
  return k;
};
const runSync = (e: Env, extraEnv: Record<string, string> = {}) => {
  const argv = e.spec.test_fdstore ? [PY, "-I", join(SUP, "holder.py"), e.sock, e.status, "--", ...guardianArgv(e)] : guardianArgv(e);
  return spawnSync(argv[0]!, argv.slice(1), { encoding: "utf8", timeout: 60_000, env: { NODE_ENV: "test", PATH: "/usr/bin:/bin", ...extraEnv } });
};
// a process killed by a signal has exitCode null and signalCode set: both mean "already gone"
const exited = (k: ChildProcess) =>
  new Promise<number>((res) =>
    k.exitCode !== null ? res(k.exitCode) : k.signalCode !== null ? res(128) : k.on("exit", (c, s) => res(c ?? (s ? 128 : -1))),
  );
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const waitFor = async (fn: () => boolean, ms = 10_000) => {
  const t = Date.now();
  while (!fn()) {
    if (Date.now() - t > ms) throw new Error("timeout waiting");
    await sleep(20);
  }
};
const payloadPids = (e: Env) => readdirSync(e.pids).filter((n) => n.startsWith("pid-")).map((n) => Number(n.slice(4)));
const once = (e: Env) => spawnSync(PY, ["-I", join(SUP, "worker_probe.py"), "once", e.auto, e.cycle], { encoding: "utf8" }).stdout.trim();
const guardianPid = (e: Env) => JSON.parse(readFileSync(e.marker, "utf8")).pid as number;
const watch = (e: Env, secs = 20) => {
  const k = spawn(PY, ["-I", join(SUP, "worker_probe.py"), "watch", e.auto, e.cycle, e.pids, String(secs)], { stdio: ["ignore", "pipe", "pipe"] });
  kids.push(k);
  let out = "";
  k.stdout!.on("data", (d) => (out += d));
  return exited(k).then(() => JSON.parse(out.trim()) as { attempts: number; busy: number; violations: number; got_after_ms: number | null });
};
// hold one dummy lock from another process (as a running worker would)
const holdLock = (path: string) => {
  const k = spawn(PY, ["-I", "-c", "import fcntl,os,sys,time\nfd=os.open(sys.argv[1],os.O_WRONLY|os.O_CREAT,0o644)\nfcntl.flock(fd,fcntl.LOCK_EX)\nprint('held',flush=True)\ntime.sleep(60)", path], { stdio: ["ignore", "pipe", "ignore"] });
  kids.push(k);
  return new Promise<ChildProcess>((res) => k.stdout!.once("data", () => res(k)));
};
const stderrOf = (k: ChildProcess) => {
  let s = "";
  k.stderr!.on("data", (d) => (s += d));
  return () => s;
};

describe("guardian: normal run and refusals", { timeout: 30_000 }, () => {
  it("holds the worker locks while the payload runs and releases them after", async () => {
    const e = setup({ secs: 1.2 });
    const k = launch(e);
    await waitFor(() => payloadPids(e).length > 0);
    expect(once(e)).toBe("BUSY");
    expect(await exited(k)).toBe(0);
    expect(once(e)).toBe("GOT");
    expect(existsSync(e.marker)).toBe(false);
    expect(readFileSync(e.status, "utf8")).toMatch(/^released \d+ guardian 0 held 3/);
  });

  it("refuses when a worker holds autostart.lock: no payload, nothing left held", async () => {
    const e = setup();
    const w = await holdLock(e.auto);
    const r = runSync(e);
    w.kill("SIGKILL");
    expect(r.status).toBe(10);
    expect(r.stderr).toContain("LOCK_BUSY autostart.lock");
    expect(payloadPids(e)).toEqual([]);
    expect(existsSync(e.marker)).toBe(false);
    await exited(w);
    expect(once(e)).toBe("GOT");
  });

  it("is all or nothing: cycle.lock busy releases autostart.lock and run.lock", async () => {
    const e = setup();
    const w = await holdLock(e.cycle);
    const r = runSync(e);
    expect(r.status).toBe(10);
    expect(r.stderr).toContain("LOCK_BUSY cycle.lock");
    // autostart and run.lock must be free while the cycle holder still runs
    const probe = spawnSync(PY, ["-I", "-c", "import fcntl,os,sys\nfor p in sys.argv[1:]:\n fd=os.open(p,os.O_RDONLY)\n fcntl.flock(fd,fcntl.LOCK_EX|fcntl.LOCK_NB)\nprint('free')", e.auto, e.run], { encoding: "utf8" });
    w.kill("SIGKILL");
    expect(probe.stdout.trim()).toBe("free");
    expect(payloadPids(e)).toEqual([]);
  });

  it("takes cycle.lock only when its directory exists (as the pilot does)", () => {
    const e = setup({ cycleDir: false, secs: 0.2 });
    const r = runSync(e);
    expect(r.status, r.stderr).toBe(0);
    expect(readFileSync(e.status, "utf8")).toMatch(/held 2/);
  });

  it("refuses a lock path that is a symlink, and a group-writable lock directory", () => {
    const e = setup();
    symlinkSync(join(e.root, "elsewhere"), e.auto);
    const r = runSync(e);
    expect(r.status).toBe(20);
    expect(r.stderr).toContain("LOCK_OPEN");
    const f = setup();
    chmodSync(join(f.root, "var/lib/sr-design-cycle"), 0o770);
    const r2 = runSync(f);
    expect(r2.status).toBe(20);
    expect(r2.stderr).toContain("PATH_WRITABLE");
    expect(payloadPids(e).concat(payloadPids(f))).toEqual([]);
  });

  it("refuses to start after an unrecovered run (marker left behind)", () => {
    const e = setup();
    writeFileSync(e.marker, "{}", { mode: 0o600 });
    const r = runSync(e);
    expect(r.status).toBe(21);
    expect(payloadPids(e)).toEqual([]);
    expect(existsSync(e.marker)).toBe(true);
  });

  it("starts no payload when the fd store does not confirm the hand-off", () => {
    const e = setup();
    const r = runSync(e, { HOLDER_NO_ACK: "1" });
    expect(r.status).toBe(20);
    expect(r.stderr).toContain("FDSTORE_NOT_CONFIRMED");
    expect(payloadPids(e)).toEqual([]);
  });

  it("reports a failed payload (exit 30) and drains", () => {
    const e = setup({ mode: "fail" });
    const r = runSync(e);
    expect(r.status).toBe(30);
    expect(r.stderr).toContain("PAYLOAD_FAILED codex 3");
  });

  it("drains on timeout: SIGTERM, then SIGKILL to a payload that ignores it; locks stay held until it is gone", async () => {
    const e = setup({ mode: "ignore-term", secs: 30, timeout: 0.6, drain: 0.6 });
    const k = launch(e);
    const err = stderrOf(k);
    await waitFor(() => payloadPids(e).length > 0);
    const w = watch(e, 15);
    expect(await exited(k)).toBe(31);
    const res = await w;
    expect(err()).toContain("KILLING");
    expect(res.violations).toBe(0);
    expect(res.got_after_ms).not.toBeNull();
  });

  it("drains on SIGTERM to the guardian (systemctl stop) and exits 31", async () => {
    const e = setup({ mode: "sleep", secs: 30, drain: 0.5 });
    const k = launch(e);
    await waitFor(() => payloadPids(e).length > 0 && existsSync(e.marker));
    process.kill(guardianPid(e), "SIGTERM");
    expect(await exited(k)).toBe(31);
    expect(once(e)).toBe("GOT");
    expect(existsSync(e.marker)).toBe(false);
  });

  it("lets only one of two concurrent guardians run", async () => {
    const e = setup({ secs: 1 });
    const second = { ...e, specPath: join(e.root, "spec2.json"), status: join(e.root, "holder2.status"), sock: join(e.root, "holder2.sock") };
    writeFileSync(second.specPath, JSON.stringify({ ...e.spec, test_fdstore: second.sock }), { mode: 0o600 });
    const a = launch(e);
    const b = launch({ ...second, spec: { ...e.spec, test_fdstore: second.sock } });
    const codes = [await exited(a), await exited(b)].sort();
    expect([[0, 10], [0, 21]]).toContainEqual(codes);
  });
});

describe("guardian: the payload cannot give the hold up", () => {
  it("hands exactly the lock descriptors to the payload and nothing else", async () => {
    const e = setup({ mode: "report-fds", secs: 0.5 });
    expect(runSync(e).status).toBe(0);
    const f = readdirSync(e.pids).find((n) => n.startsWith("fds-"))!;
    expect(readFileSync(join(e.pids, f), "utf8").trim().split(" ")).toHaveLength(3);
  });

  it("a sealed payload gets EPERM for unlock, close and dup2-over on every lock descriptor", () => {
    const e = setup({ mode: "try-unlock", secs: 0.3 });
    expect(runSync(e).status).toBe(0);
    const f = readdirSync(e.pids).find((n) => n.startsWith("unlock-"))!;
    const res = readFileSync(join(e.pids, f), "utf8").trim().split(" ");
    expect(res).toHaveLength(9);
    expect(res.every((x) => x.endsWith(":errno1"))).toBe(true);
  });
});

// The core of R-01: kill the guardian (SIGKILL: no handler, no cleanup) while the payload and an orphaned
// grandchild live, then hammer the locks the way the worker takes them. A violation is any moment the dummy
// worker holds both locks while a payload process (not a zombie) still exists.
describe("guardian: SIGKILL of the guardian (R-01)", { timeout: 60_000 }, () => {
  const killRun = async (o: Opts) => {
    const e = setup({ mode: "grandchild", secs: 0.8, ...o });
    const k = launch(e);
    await waitFor(() => payloadPids(e).length >= 2 && existsSync(e.marker));
    const w = watch(e, 15);
    process.kill(guardianPid(e), "SIGKILL");
    const res = await w;
    await exited(k);
    return res;
  };

  it("L1 + L2 together: no violation", async () => {
    const res = await killRun({});
    expect(res.violations).toBe(0);
    expect(res.busy).toBeGreaterThan(0);
    expect(res.got_after_ms).not.toBeNull();
  });

  it("L2 alone (no fd store): the sealed payload and grandchild keep the locks", async () => {
    const res = await killRun({ fdstore: false });
    expect(res.violations).toBe(0);
    expect(res.got_after_ms).not.toBeNull();
  });

  it("L1 alone (unsealed payload that closes its descriptors): the store keeps them until every process is gone", async () => {
    const e = setup({ mode: "close-fds", secs: 1.2, seal: false });
    const k = launch(e);
    await waitFor(() => payloadPids(e).length >= 1 && existsSync(e.marker));
    await sleep(100); // the payload has closed its copies by now
    const w = watch(e, 15);
    process.kill(guardianPid(e), "SIGKILL");
    const res = await w;
    await exited(k);
    expect(res.violations).toBe(0);
    expect(res.got_after_ms).not.toBeNull();
  });

  it("control: with neither hold the test does see the violation (the check is not blind)", async () => {
    const e = setup({ mode: "close-fds", secs: 1.5, seal: false, fdstore: false });
    const k = launch(e);
    await waitFor(() => payloadPids(e).length >= 1 && existsSync(e.marker));
    await sleep(100);
    const w = watch(e, 15);
    process.kill(guardianPid(e), "SIGKILL");
    const res = await w;
    await exited(k);
    expect(res.violations).toBeGreaterThan(0);
  });

  it("repeated kills at random moments never give the worker the locks while a payload process lives", async () => {
    let total = 0;
    for (let i = 0; i < 8; i++) {
      const e = setup({ mode: "grandchild", secs: 0.6, fdstore: i % 2 === 0 });
      const k = launch(e);
      await waitFor(() => payloadPids(e).length >= 1 && existsSync(e.marker));
      const w = watch(e, 15);
      await sleep(Math.floor(Math.random() * 400));
      try {
        process.kill(guardianPid(e), "SIGKILL");
      } catch {
        /* already finished: still a valid sample */
      }
      const res = await w;
      await exited(k);
      expect(res.got_after_ms).not.toBeNull();
      total += res.violations;
    }
    expect(total).toBe(0);
  }, 120_000);
});
