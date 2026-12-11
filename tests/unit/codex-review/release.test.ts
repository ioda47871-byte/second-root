import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";

// Crosswalk task #ht9cb3 (Codex reviewer prototype, R-04): releases come only from the owner-named commit's git
// objects and must match the reviewed manifest; launch.sh verifies before it does anything; `run` is disabled.
// T0 only: a throwaway git repo, a temp directory standing for /, a fake Codex binary. No root, no /etc, no
// /usr/local, no systemd, no network.
const REPO = join(__dirname, "../../..");
const DIR = join(REPO, "scripts/codex-review");
const PY = "/usr/bin/python3";
const roots: string[] = [];
afterAll(() => roots.forEach((r) => rmSync(r, { recursive: true, force: true })));
const sha = (b: Buffer | string) => createHash("sha256").update(b).digest("hex");
const RELEASE_FILES = ["guardian.py", "gateway.py", "relay.py", "seal_exec.py", "plan.py", "launch.sh", "config/config.toml", "config/config-login.toml", "config/requirements.toml", "config/AGENTS.md", "config/test-prompt.md"];

const git = (cwd: string, ...args: string[]) => {
  const r = spawnSync("git", ["-c", "user.email=t@example.invalid", "-c", "user.name=t", "-c", "commit.gpgsign=false", ...args], { cwd, encoding: "utf8" });
  expect(r.status, r.stderr).toBe(0);
  return r.stdout.trim();
};

// a throwaway repo holding a copy of scripts/codex-review whose manifest names a fake Codex binary
const fixture = () => {
  const t = mkdtempSync(join(tmpdir(), "sr-release-"));
  roots.push(t);
  const root = join(t, "root");
  const clone = join(t, "clone");
  mkdirSync(root, { mode: 0o755 });
  mkdirSync(join(clone, "scripts"), { recursive: true });
  cpSync(DIR, join(clone, "scripts/codex-review"), { recursive: true });
  const codex = join(t, "codex-bin");
  writeFileSync(codex, "#!/bin/false\nfake codex for tests\n", { mode: 0o755 });
  const manifest = (dir: string) =>
    RELEASE_FILES.map((f) => `${sha(readFileSync(join(dir, f)))}  ${f}`).join("\n") + `\n${sha(readFileSync(codex))}  @codex\n`;
  writeFileSync(join(clone, "scripts/codex-review/MANIFEST.sha256"), manifest(join(clone, "scripts/codex-review")));
  git(clone, "init", "-q");
  git(clone, "add", "-A");
  git(clone, "commit", "-qm", "release A");
  const env = { NODE_ENV: "test" as const, PATH: "/usr/bin:/bin", SR_REVIEW_TEST_ROOT: root, SR_REVIEW_TEST_CLONE: clone, SR_REVIEW_TEST_CODEX: codex };
  return { t, root, clone, codex, env, head: () => git(clone, "rev-parse", "HEAD"), manifest };
};
type Fx = ReturnType<typeof fixture>;
const install = (fx: Fx, ...args: string[]) => spawnSync("bash", [join(DIR, "install.sh"), ...args], { encoding: "utf8", env: fx.env });
const launch = (fx: Fx, args: string[], input?: string, extra: Record<string, string> = {}) =>
  spawnSync("bash", [join(fx.root, "usr/local/lib/sr-codex-review/releases", readFileSync(join(fx.root, "etc/sr-codex-review/current"), "utf8").trim(), "launch.sh"), ...args], { encoding: "utf8", env: { ...fx.env, ...extra }, input });
const rel = (fx: Fx, s: string) => join(fx.root, "usr/local/lib/sr-codex-review/releases", s);

describe("manifest", () => {
  it("MANIFEST.sha256 matches the release files in this commit", () => {
    const r = spawnSync(PY, ["-I", join(DIR, "manifest.py"), "--check"], { encoding: "utf8" });
    expect(r.stdout.trim()).toBe("MANIFEST_OK");
  });

  it("pins the same Codex binary imagefirst-autorun-setup.sh already pins", () => {
    const setup = readFileSync(join(REPO, "scripts/sales-design-worker/imagefirst-autorun-setup.sh"), "utf8");
    const pinned = /\[codex\]=([0-9a-f]{64})/.exec(setup)![1];
    const mine = /^([0-9a-f]{64}) {2}@codex$/m.exec(readFileSync(join(DIR, "MANIFEST.sha256"), "utf8"))![1];
    expect(mine).toBe(pinned);
  });
});

describe("install.sh", () => {
  it("installs from the commit's git objects, matching the manifest; launch.sh verify passes", () => {
    const fx = fixture();
    const head = fx.head();
    // a working-tree edit after the commit must not reach the release
    writeFileSync(join(fx.clone, "scripts/codex-review/gateway.py"), "# tampered in the working tree\n");
    const r = install(fx, head);
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toMatch(new RegExp(`^INSTALL_OK ${head} 12`));
    expect(readFileSync(join(rel(fx, head), "gateway.py"), "utf8")).toBe(readFileSync(join(DIR, "gateway.py"), "utf8"));
    expect((statSync(join(rel(fx, head), "codex")).mode & 0o777).toString(8)).toBe("711");
    expect(readFileSync(join(fx.root, "etc/sr-codex-review/current"), "utf8").trim()).toBe(head);
    const v = launch(fx, ["verify"]);
    expect(v.status, v.stderr).toBe(0);
    expect(v.stdout.trim()).toBe(`VERIFY_OK ${head} 12`);
  });

  it("refuses when the clone is not at the named commit, or the name is not a 40-hex SHA", () => {
    const fx = fixture();
    expect(install(fx, "0".repeat(40)).stderr).toContain("CLONE_NOT_AT_SHA");
    expect(install(fx, "HEAD").stderr).toContain("USAGE");
    expect(existsSync(join(fx.root, "etc/sr-codex-review/current"))).toBe(false);
  });

  it("refuses a commit whose files do not match its own manifest, and a Codex binary with another hash", () => {
    const fx = fixture();
    writeFileSync(join(fx.clone, "scripts/codex-review/relay.py"), "# changed but manifest not updated\n");
    git(fx.clone, "commit", "-qam", "bad");
    const r = install(fx, fx.head());
    expect(r.status).toBe(20);
    expect(r.stderr).toContain("BLOB_HASH_MISMATCH");
    expect(existsSync(rel(fx, fx.head()))).toBe(false);
    expect(existsSync(join(fx.root, "etc/sr-codex-review/current"))).toBe(false);

    const fy = fixture();
    writeFileSync(fy.codex, "different binary\n");
    const r2 = install(fy, fy.head());
    expect(r2.stderr).toContain("CODEX_HASH_MISMATCH");
    expect(existsSync(rel(fy, fy.head()))).toBe(false);
  });

  it("keeps old releases; --rollback verifies and points current back; a tampered release is refused", () => {
    const fx = fixture();
    const a = fx.head();
    expect(install(fx, a).status).toBe(0);
    writeFileSync(join(fx.clone, "scripts/codex-review/config/test-prompt.md"), "release B prompt\n");
    writeFileSync(join(fx.clone, "scripts/codex-review/MANIFEST.sha256"), fx.manifest(join(fx.clone, "scripts/codex-review")));
    git(fx.clone, "commit", "-qam", "release B");
    const b = fx.head();
    expect(install(fx, b).status).toBe(0);
    expect(readFileSync(join(fx.root, "etc/sr-codex-review/current"), "utf8").trim()).toBe(b);
    const rb = install(fx, "--rollback", a);
    expect(rb.status, rb.stderr).toBe(0);
    expect(rb.stdout).toMatch(/^ROLLBACK_OK/);
    expect(readFileSync(join(fx.root, "etc/sr-codex-review/current"), "utf8").trim()).toBe(a);
    expect(existsSync(rel(fx, b))).toBe(true);

    writeFileSync(join(rel(fx, b), "guardian.py"), "# tampered release\n");
    expect(install(fx, "--rollback", b).stderr).toContain("RELEASE_HASH_MISMATCH");
    expect(readFileSync(join(fx.root, "etc/sr-codex-review/current"), "utf8").trim()).toBe(a);
    expect(install(fx, "--rollback", "f".repeat(40)).stderr).toContain("NO_SUCH_RELEASE");
  });

  it("re-installing the same commit reuses an identical release and refuses a modified one", () => {
    const fx = fixture();
    const h = fx.head();
    expect(install(fx, h).status).toBe(0);
    expect(install(fx, h).status).toBe(0);
    writeFileSync(join(rel(fx, h), "relay.py"), "# modified\n");
    expect(install(fx, h).stderr).toContain("RELEASE_HASH_MISMATCH");
  });

  it("will not run as an ordinary user outside a test root", () => {
    const r = spawnSync("bash", [join(DIR, "install.sh"), "0".repeat(40)], { encoding: "utf8", env: { NODE_ENV: "test", PATH: "/usr/bin:/bin" } });
    if (process.getuid!() !== 0) expect(r.stderr).toContain("NOT_ROOT");
  });
});

describe("launch.sh", () => {
  const installed = () => {
    const fx = fixture();
    expect(install(fx, fx.head()).status).toBe(0);
    return fx;
  };

  it("verify catches a changed file, a writable directory and a symlinked file", () => {
    const fx = installed();
    const h = fx.head();
    writeFileSync(join(rel(fx, h), "config/AGENTS.md"), "# changed\n");
    expect(launch(fx, ["verify"]).stderr).toContain("HASH_MISMATCH");

    const fy = installed();
    chmodSync(rel(fy, fy.head()), 0o775);
    expect(launch(fy, ["verify"]).stderr).toContain("UNTRUSTED_PATH");

    const fz = installed();
    const target = join(rel(fz, fz.head()), "relay.py");
    const copy = join(fz.t, "relay-copy.py");
    cpSync(target, copy);
    unlinkSync(target);
    symlinkSync(copy, target);
    expect(launch(fz, ["verify"]).stderr).toContain("UNTRUSTED_FILE");
  });

  it("set-key stores a key 0600 from hidden input, never prints it, refuses to overwrite and refuses bad input", () => {
    const fx = installed();
    mkdirSync(join(fx.root, "var/lib/sr-codex-review/gw-secrets"), { recursive: true, mode: 0o700 });
    chmodSync(join(fx.root, "var"), 0o755);
    const key = "cwa_TESTCANARYSETKEY0123456789";
    const r = launch(fx, ["set-key", "ro"], key + "\n");
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout.trim()).toBe("KEY_STORED ro");
    const f = join(fx.root, "var/lib/sr-codex-review/gw-secrets/cw-ro");
    expect(readFileSync(f, "utf8")).toBe(key);
    expect((statSync(f).mode & 0o777).toString(8)).toBe("600");
    expect(r.stdout + r.stderr).not.toContain("CANARY");
    expect(launch(fx, ["set-key", "ro"], "cwa_ANOTHERKEYVALUE0123456789\n").stderr).toContain("KEY_EXISTS");
    expect(readFileSync(f, "utf8")).toBe(key);
    const bad = launch(fx, ["set-key", "out"], "not-a-key BADCANARY\n");
    expect(bad.stderr).toContain("KEY_FORMAT");
    expect(bad.stdout + bad.stderr).not.toContain("BADCANARY");
    expect(existsSync(join(fx.root, "var/lib/sr-codex-review/gw-secrets/cw-out"))).toBe(false);
    expect(launch(fx, ["set-key", "admin"], key + "\n").stderr).toContain("USAGE");
  });

  it("run is disabled in the prototype", () => {
    const fx = installed();
    const r = launch(fx, ["run", "mohaix"]);
    expect(r.status).toBe(20);
    expect(r.stderr).toContain("PROTOTYPE_NO_RUN");
  });

  it("recover clears a marker only when nothing of the reviewer is left", () => {
    const fx = installed();
    const state = join(fx.root, "var/lib/sr-codex-review");
    mkdirSync(state, { recursive: true, mode: 0o700 });
    chmodSync(join(fx.root, "var"), 0o755);
    expect(launch(fx, ["recover"]).stdout.trim()).toBe("RECOVER_NOTHING");
    writeFileSync(join(state, "active"), "{}");
    const busy = launch(fx, ["recover"], undefined, { SR_REVIEW_TEST_BUSY: "1" });
    expect(busy.status).toBe(10);
    expect(existsSync(join(state, "active"))).toBe(true);
    expect(launch(fx, ["recover"]).stdout.trim()).toBe("RECOVER_OK");
    expect(existsSync(join(state, "active"))).toBe(false);
  });

  it("plan composes the unit and the sandboxes without starting anything", () => {
    const fx = installed();
    const r = launch(fx, ["plan", "mohaix"], undefined, { SR_REVIEW_TEST_UIDS: "61001:61002" });
    expect(r.status, r.stderr).toBe(0);
    const p = JSON.parse(r.stdout);
    const props: string[] = p.systemd_run.filter((_: string, i: number, a: string[]) => a[i - 1] === "-p");
    for (const want of ["Delegate=yes", "FileDescriptorStoreMax=8", "NotifyAccess=main", "KillMode=mixed", "NetworkNamespacePath=/run/netns/srjail", "ProtectHome=tmpfs", "NoNewPrivileges=yes", "LimitCORE=0"]) expect(props).toContain(want);
    expect(props.filter((x) => x.startsWith("LoadCredential="))).toHaveLength(2);
    expect(p.spec.mode).toBe("systemd");
    expect(p.spec.wiring.codex_fd_number).toBe(63);
    for (const pl of p.spec.payloads) {
      const a: string[] = pl.argv;
      expect(a).toContain("--clearenv");
      expect(a).toContain("--die-with-parent");
      expect(a).toContain("--new-session");
      expect(a.some((x, i) => x === "--ro-bind" && a[i + 1] === "/" && a[i + 2] === "/")).toBe(false);
      expect(a.join(" ")).not.toContain("gw-secrets");
      // no host home, spool or export mount and no worker config is bound in (the reviewer's own state dir is
      // .../var/lib/sr-codex-review/home, which is intended)
      expect(a.filter((x) => /^\/(home|srv|mnt|root)(\/|$)/.test(x))).toEqual([]);
      expect(a.join(" ")).not.toContain("sr-design-worker");
    }
    expect(p.spec.payloads.map((x: { uid: number }) => x.uid)).toEqual([61002, 61001]);
    expect(p.gateway_config.upstream).toBe("https://mcp.crosswalk.to");
    expect(p.gateway_config.test_upstream).toBeUndefined();
    expect(p.gateway_config.out_room).not.toBe(p.gateway_config.read_room);
  });

  it("will not run as an ordinary user outside a test root", () => {
    const r = spawnSync("bash", [join(DIR, "launch.sh"), "verify"], { encoding: "utf8", env: { NODE_ENV: "test", PATH: "/usr/bin:/bin" } });
    if (process.getuid!() !== 0) expect(r.stderr).toContain("NOT_ROOT");
  });
});

describe("nothing existing calls the prototype", () => {
  it("no file outside scripts/codex-review, its tests and its doc names it", () => {
    const r = spawnSync("git", ["grep", "-l", "codex-review/", "--", ".", ":!scripts/codex-review", ":!tests/unit/codex-review", ":!tests/support/codex-review", ":!docs/operations/codex-reviewer.md"], { cwd: REPO, encoding: "utf8" });
    expect(r.stdout.trim()).toBe("");
  });
});
