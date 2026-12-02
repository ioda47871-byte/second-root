/**
 * Neutral file helpers for the PRIVATE store (~/second-root-business): 0700 directories, 0600 files written
 * atomically (temp → fsync → rename → directory fsync), and an exclusive lock file next to the target.
 *
 * Shared by the stores that keep files next to a case (the hearing record, generated specs, sales research...).
 * They REFUSE the case ledger's canonical file: only lib/case-ledger/store.ts writes or locks `case.json` (and its
 * temp / lock siblings), through its own validated, gated path (validate → owner gate → revision → lock → write).
 * A caller that needs to change the ledger uses the ledger store's API, never these helpers.
 *
 * These helpers do not check WHERE the path is: call assertRootAllowed (lib/case-ledger/store.ts) on the root first.
 */
import { chmodSync, closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, unlinkSync, writeSync } from "node:fs";
import { basename, dirname } from "node:path";

export class PrivateStoreError extends Error {
  constructor(
    public code: "CASE_JSON_RESERVED" | "PRIVATE_LOCKED",
    public path: string,
    detail = "",
  ) {
    super(`${code}: ${path}${detail ? ` (${detail})` : ""}`);
  }
}

/** True for the ledger's canonical file and its siblings (case.json, case.json.lock, case.json.tmp-*), any case, after NFKC. */
export function isLedgerCaseFile(path: string): boolean {
  return /^case\.json($|\.)/i.test(basename(path).normalize("NFKC"));
}

function refuseLedger(path: string) {
  if (isLedgerCaseFile(path)) throw new PrivateStoreError("CASE_JSON_RESERVED", path, "only the case ledger store writes case.json");
}

/** Creates a directory (and its parents) 0700. An existing directory is left as it is. */
export function ensurePrivateDir(path: string): void {
  if (existsSync(path)) return;
  mkdirSync(path, { recursive: true, mode: 0o700 });
  chmodSync(path, 0o700);
}

/** Writes a 0600 file atomically. Refuses case.json. */
export function atomicWritePrivate(path: string, data: string | Buffer): void {
  refuseLedger(path);
  const tmp = `${path}.tmp-${process.pid}`;
  // a stale temp file (or a symlink planted there) is removed, then the temp file is created exclusively
  try {
    unlinkSync(tmp);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
  }
  const fd = openSync(tmp, "wx", 0o600);
  try {
    writeSync(fd, typeof data === "string" ? Buffer.from(data, "utf8") : data);
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
  renameSync(tmp, path);
  chmodSync(path, 0o600);
  try {
    const dfd = openSync(dirname(path), "r");
    try {
      fsyncSync(dfd);
    } finally {
      closeSync(dfd);
    }
  } catch {
    // some filesystems (a Windows drive under WSL) cannot fsync a directory; the file itself is synced
  }
}

/**
 * Runs `fn` holding `<path>.lock` (created exclusively, holding the pid and the time). An existing lock is
 * PRIVATE_LOCKED with its holder; a lock left by a crashed process is removed by hand after checking the pid
 * (`ps -p <pid>`). Refuses case.json.
 */
export function withPrivateLock<T>(path: string, fn: () => T): T {
  refuseLedger(path);
  const lock = `${path}.lock`;
  let fd: number;
  try {
    fd = openSync(lock, "wx", 0o600);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "EEXIST") {
      let holder = "";
      try {
        holder = readFileSync(lock, "utf8").trim();
      } catch {
        holder = "unreadable";
      }
      throw new PrivateStoreError("PRIVATE_LOCKED", lock, `held by ${holder || "unknown"}; if that pid is not running, delete the lock file`);
    }
    throw e;
  }
  try {
    writeSync(fd, `pid=${process.pid} at=${new Date().toISOString()}\n`);
    return fn();
  } finally {
    closeSync(fd);
    unlinkSync(lock);
  }
}
