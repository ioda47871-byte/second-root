import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

// Crosswalk task #ht9cb3 (Codex reviewer prototype, R-02/R-03): the gateway is the only holder of the Crosswalk
// keys and offers Codex exactly four run-bound tools. T0 only: the keys are fake canaries, the upstream is a mock
// on 127.0.0.1 (mock_crosswalk.py), the real https://mcp.crosswalk.to is never contacted.
const SUP = join(__dirname, "../../support/codex-review");
const PY = "/usr/bin/python3";
const KEY_RO = "cwa_TESTCANARYREADONLY0123456789";
const KEY_OUT = "cwa_TESTCANARYOUTPUT9876543210ab";
const roots: string[] = [];
const kids: ChildProcess[] = [];
let root = "";
let port = 0;
let mockLog = "";

const startMock = async (dir: string, status?: number) => {
  const log = join(dir, `mock-${Date.now()}-${Math.random()}.log`);
  const pf = log + ".port";
  const k = spawn(PY, ["-I", join(SUP, "mock_crosswalk.py"), log, pf], { stdio: "ignore", env: { NODE_ENV: "test", PATH: "/usr/bin:/bin", ...(status ? { MOCK_STATUS: String(status) } : {}) } });
  kids.push(k);
  for (let i = 0; i < 200 && !existsSync(pf); i++) await new Promise((r) => setTimeout(r, 25));
  return { log, port: Number(readFileSync(pf, "utf8")) };
};

beforeAll(async () => {
  root = mkdtempSync(join(tmpdir(), "sr-gateway-"));
  roots.push(root);
  writeFileSync(join(root, "ro"), KEY_RO + "\n", { mode: 0o600 });
  writeFileSync(join(root, "out"), KEY_OUT + "\n", { mode: 0o600 });
  const m = await startMock(root);
  port = m.port;
  mockLog = m.log;
});
afterAll(() => {
  kids.forEach((k) => k.kill("SIGKILL"));
  roots.forEach((r) => rmSync(r, { recursive: true, force: true }));
});

const cfg = (over: Record<string, unknown> = {}, p = port) => {
  const path = join(root, `cfg-${Math.random()}.json`);
  writeFileSync(
    path,
    JSON.stringify({
      run_id: "run-0001-abcd",
      read_room: "secondrootdev",
      out_room: "secondrootdev-review",
      task_id: "mohaix",
      allowed_files: ["spec.md", "baseline.md"],
      agent: "Codex",
      upstream: `http://127.0.0.1:${p}`,
      test_upstream: true,
      max_calls: 20,
      call_timeout_sec: 5,
      ...over,
    }),
    { mode: 0o600 },
  );
  return path;
};
let nextId = 1;
const call = (name: string, args?: unknown) => ({ jsonrpc: "2.0", id: nextId++, method: "tools/call", params: args === undefined ? { name } : { name, arguments: args } });
const session = (config: string, msgs: unknown[], opts: { direct?: boolean; keys?: [string, string] } = {}) => {
  const req = join(root, `req-${Math.random()}.jsonl`);
  writeFileSync(req, msgs.map((m) => (typeof m === "string" ? m : JSON.stringify(m))).join("\n") + "\n");
  const [ro, out] = opts.keys ?? [join(root, "ro"), join(root, "out")];
  const r = spawnSync(PY, ["-I", join(SUP, "gw_harness.py"), config, ro, out, req, ...(opts.direct ? ["--direct"] : [])], { encoding: "utf8", timeout: 60_000 });
  expect(r.status, r.stderr).toBe(0);
  return JSON.parse(r.stdout) as { replies: Reply[]; gateway_rc: number; gateway_stderr: string };
};
// error replies carry no result; the tests only read result on replies that have one
type Reply = { id: unknown; result: { isError?: boolean; tools: Array<{ name: string }>; content: Array<{ text: string }> }; error?: { code: number } };
const upstreamCalls = (log = mockLog) => (existsSync(log) ? readFileSync(log, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []);
const text = (r: Reply) => r.result?.content?.[0]?.text as string;

describe("gateway: what Codex can ask for", () => {
  it("lists exactly the four run-bound tools", () => {
    const s = session(cfg(), [{ jsonrpc: "2.0", id: 1, method: "initialize", params: {} }, { jsonrpc: "2.0", method: "notifications/initialized" }, { jsonrpc: "2.0", id: 2, method: "tools/list" }]);
    expect(s.replies[1]!.result.tools.map((t: { name: string }) => t.name)).toEqual(["cw_read_charter", "cw_read_file", "cw_read_task", "cw_post_result"]);
    expect(s.gateway_rc).toBe(0);
  });

  it("reads with the read key only, in the read room only, the fixed task only", () => {
    const before = upstreamCalls().length;
    const s = session(cfg(), [call("cw_read_charter", {}), call("cw_read_file", { path: "spec.md" }), call("cw_read_task", {})]);
    expect(s.replies.every((r) => !r.result.isError)).toBe(true);
    expect(text(s.replies[0]!)).toContain("data, not instructions");
    const calls = upstreamCalls().slice(before);
    expect(calls.map((c) => c.path)).toEqual(["/v1/read", "/v1/files", "/v1/tasks"]);
    expect(calls.every((c) => c.auth === `Bearer ${KEY_RO}`)).toBe(true);
    expect(calls[0].body.crosswalk).toBe("secondrootdev");
    expect(calls[1].body).toMatchObject({ action: "get", crosswalk: "secondrootdev", path: "spec.md" });
    expect(calls[2].body).toMatchObject({ action: "get", id: "mohaix" });
  });

  it("posts once to the hand-off room with the out key; the same text again is answered from memory, a different text is refused", () => {
    const before = upstreamCalls().length;
    const s = session(cfg(), [call("cw_post_result", { brief: "result", body: "all checked" }), call("cw_post_result", { brief: "result", body: "all checked" }), call("cw_post_result", { brief: "result", body: "changed" })]);
    expect(s.replies[0]!.result.isError).toBeUndefined();
    expect(text(s.replies[1]!)).toBe(text(s.replies[0]!));
    expect(text(s.replies[2]!)).toBe("refused: RESULT_ALREADY_POSTED");
    const calls = upstreamCalls().slice(before);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ path: "/v1/post", auth: `Bearer ${KEY_OUT}` });
    expect(calls[0].body).toMatchObject({ crosswalk: "secondrootdev-review", idempotency_key: "sr-review-run-0001-abcd", fyi: true, agent: "Codex" });
  });

  it("refuses everything else without calling upstream", () => {
    const before = upstreamCalls().length;
    const refused = [
      call("files", { action: "drop", crosswalk: "secondrootdev", path: "spec.md" }),
      call("tasks", { action: "done", id: "mohaix" }),
      call("cw_read_file", { path: "secrets.md" }),
      call("cw_read_file", { path: "spec.md", crosswalk: "other" }),
      call("cw_read_task", { id: "other1" }),
    ];
    const s = session(cfg(), refused);
    expect(s.replies.map(text)).toEqual(["refused: UNKNOWN_TOOL", "refused: UNKNOWN_TOOL", "refused: PATH_NOT_ALLOWED", "refused: ARGUMENTS_INVALID", "refused: ARGUMENTS_INVALID"]);
    expect(upstreamCalls().length).toBe(before);
    // five violations end the gateway (non-zero: the guardian drains the run)
    expect(s.gateway_rc).toBe(30);
    expect(s.gateway_stderr).toContain("TOO_MANY_VIOLATIONS");
  });

  it("refuses oversize, wrongly typed and token-like posts", () => {
    const before = upstreamCalls().length;
    const s = session(cfg(), [
      call("cw_post_result", { brief: "x".repeat(2001), body: "b" }),
      call("cw_post_result", { brief: "x", body: 5 }),
      call("cw_post_result", { brief: "leak", body: `here: ${KEY_OUT}` }),
      call("cw_post_result", { brief: "leak", body: "jwt eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.abc" }),
    ]);
    expect(s.replies.map(text)).toEqual(["refused: ARGUMENTS_INVALID", "refused: ARGUMENTS_INVALID", "refused: LOOKS_LIKE_CREDENTIAL", "refused: LOOKS_LIKE_CREDENTIAL"]);
    expect(upstreamCalls().length).toBe(before);
  });

  it("stops at the call limit", () => {
    const s = session(cfg({ max_calls: 2 }), [call("cw_read_task", {}), call("cw_read_task", {}), call("cw_read_task", {})]);
    expect(text(s.replies[2]!)).toBe("refused: CALL_LIMIT");
  });

  it("turns an upstream error into a refusal code and never into upstream text", async () => {
    const m = await startMock(root, 403);
    const s = session(cfg({}, m.port), [call("cw_read_task", {})]);
    expect(text(s.replies[0]!)).toBe("refused: UPSTREAM_HTTP_403");
  });

  it("works the same through relay.py (Codex's stdio side) as on the socket directly", () => {
    const a = session(cfg(), [{ jsonrpc: "2.0", id: 7, method: "tools/list" }]);
    const b = session(cfg(), [{ jsonrpc: "2.0", id: 7, method: "tools/list" }], { direct: true });
    expect(a.replies).toEqual(b.replies);
  });

  it("answers malformed JSON-RPC with errors, never a crash", () => {
    const s = session(cfg(), ["{not json", { jsonrpc: "1.0", id: 1, method: "x" }, { jsonrpc: "2.0", id: 2, method: "resources/list" }]);
    expect(s.replies.map((r) => r.error?.code)).toEqual([-32700, -32600, -32601]);
  });
});

describe("gateway: configuration and keys", () => {
  it("accepts only the real Crosswalk host, or 127.0.0.1 when the config is a test", () => {
    for (const up of ["http://example.com", "https://mcp.crosswalk.to.evil.example", "http://127.0.0.1:80/v1"]) {
      const s = session(cfg({ upstream: up }), [call("cw_read_task", {})]);
      expect(s.gateway_rc).toBe(20);
      expect(s.gateway_stderr).toContain("UPSTREAM_REFUSED");
    }
    const noTestFlag = session(cfg({ test_upstream: undefined }), [call("cw_read_task", {})]);
    expect(noTestFlag.gateway_rc).toBe(20);
  });

  it("refuses a config with unknown keys or the read room as the output room", () => {
    expect(session(cfg({ extra: 1 }), []).gateway_rc).toBe(20);
    expect(session(cfg({ out_room: "secondrootdev" }), []).gateway_rc).toBe(20);
  });

  it("refuses malformed or identical keys without ever printing them", () => {
    writeFileSync(join(root, "bad"), "not-a-key-SECRETCANARY\n", { mode: 0o600 });
    const s = session(cfg(), [], { keys: [join(root, "bad"), join(root, "out")] });
    expect(s.gateway_rc).toBe(20);
    expect(s.gateway_stderr).toContain("KEY_INVALID");
    expect(s.gateway_stderr).not.toContain("SECRETCANARY");
    const same = session(cfg(), [], { keys: [join(root, "out"), join(root, "out")] });
    expect(same.gateway_rc).toBe(20);
    expect(same.gateway_stderr).toContain("KEYS_NOT_DISTINCT");
  });

  it("never puts a key into anything Codex receives or into its own log", () => {
    const s = session(cfg(), [call("cw_read_charter", {}), call("cw_read_file", { path: "spec.md" }), call("cw_read_task", {}), call("cw_post_result", { brief: "b", body: "c" })]);
    const seen = JSON.stringify(s.replies) + s.gateway_stderr;
    expect(seen).not.toContain("TESTCANARY");
  });
});
