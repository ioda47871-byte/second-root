/**
 * DEV-380 studio pack (LOCAL PROTOTYPE, review #hwb26g S2): what a change from the CMS branch may contain, read from the
 * git diff itself — not from file names alone.
 *
 *   node --import tsx experiments/pages-cms/studio/cms-diff-check.ts <trusted checkout> <base sha> <head sha>
 *
 * Meant to run from the PROTECTED side: the trusted checkout's own copy of this file, never one the change brings (a
 * change may not touch code at all, so its copy would be refused anyway). It runs git read-only (diff, cat-file) with
 * arguments, no shell, and never executes anything from the change. Wiring it into CI is design only (not done here).
 *
 * Refused: a path outside content/{case,concept,guide,news}/<uuid>.json and media/<picture>; a rename or copy whose old
 * or new path is outside them, or that moves a file to another folder; a type change; a mode other than a regular file
 * 100644 (a symlink 120000, a submodule 160000, an executable 100755); an entry file over 64 KiB or that is not a JSON
 * object; a picture over 10 MiB, whose bytes are not the format its extension says (or HEIF), or that still carries
 * EXIF / XMP metadata (the browser removes it before upload; metadata here means it went around the CMS) or cannot be
 * read for it. A deletion is allowed for allowed paths only.
 */
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { scanMeta } from "../exif-scan";
import { imageMeta, isHeif } from "../image-meta";
import { isCmsPath, MAX_ENTRY_BYTES } from "./studio-check";

const run = promisify(execFile);
export const MAX_PICTURE_BYTES = 10 * 1024 * 1024;

export type DiffEntry = { status: string; oldMode: string; newMode: string; newBlob: string; oldPath: string; newPath: string };

/** Parses `git diff --raw -z -M --no-abbrev` output. */
export function parseRawDiff(raw: string): DiffEntry[] {
  const parts = raw.split("\0");
  const out: DiffEntry[] = [];
  for (let i = 0; i < parts.length; ) {
    const head = parts[i++];
    if (!head) continue;
    const m = /^:(\d{6}) (\d{6}) ([0-9a-f]+) ([0-9a-f]+) ([A-Z])\d*$/.exec(head);
    if (!m) throw new Error(`unreadable diff line: ${head}`);
    const status = m[5]!;
    const oldPath = parts[i++] ?? "";
    const newPath = status === "R" || status === "C" ? (parts[i++] ?? "") : oldPath;
    out.push({ status, oldMode: m[1]!, newMode: m[2]!, newBlob: m[4]!, oldPath, newPath });
  }
  return out;
}

const folderOf = (p: string) => p.slice(0, p.lastIndexOf("/"));
const extFormat = (p: string) => ({ png: "png", jpg: "jpeg", jpeg: "jpeg", webp: "webp" })[p.slice(p.lastIndexOf(".") + 1).toLowerCase()];

/** The problems of a change (empty: allowed). readBlob reads a blob's bytes by its id. */
export async function checkCmsDiff(entries: readonly DiffEntry[], readBlob: (id: string) => Promise<Buffer>): Promise<string[]> {
  const problems: string[] = [];
  for (const e of entries) {
    const at = e.status === "R" || e.status === "C" ? `${e.oldPath} -> ${e.newPath}` : e.newPath;
    if (!["A", "M", "D", "R", "C"].includes(e.status)) {
      problems.push(`${at}: change type ${e.status} is not allowed`);
      continue;
    }
    const paths = e.status === "A" || e.status === "C" ? [e.newPath] : e.status === "D" ? [e.oldPath] : [e.oldPath, e.newPath];
    const bad = paths.filter((p) => !isCmsPath(p));
    if (bad.length) {
      problems.push(`${at}: path not allowed (${bad.join(", ")})`);
      continue;
    }
    if ((e.status === "R" || e.status === "C") && folderOf(e.oldPath) !== folderOf(e.newPath)) {
      problems.push(`${at}: moves a file to another folder`);
      continue;
    }
    if (e.status === "D") {
      if (e.oldMode !== "100644") problems.push(`${at}: deletes a non-regular file (${e.oldMode})`);
      continue;
    }
    if (e.newMode !== "100644") {
      problems.push(`${at}: mode ${e.newMode} is not a regular file (100644)`);
      continue;
    }
    const bytes = await readBlob(e.newBlob);
    if (e.newPath.endsWith(".json")) {
      if (bytes.length > MAX_ENTRY_BYTES) problems.push(`${at}: entry over ${MAX_ENTRY_BYTES} bytes`);
      else {
        let v: unknown;
        try {
          v = JSON.parse(bytes.toString("utf8"));
        } catch {
          v = null;
        }
        if (!v || typeof v !== "object" || Array.isArray(v)) problems.push(`${at}: not a JSON object`);
      }
      continue;
    }
    if (bytes.length > MAX_PICTURE_BYTES) {
      problems.push(`${at}: picture over ${MAX_PICTURE_BYTES} bytes`);
      continue;
    }
    const meta = imageMeta(bytes);
    if (isHeif(bytes) || !meta || meta.format !== extFormat(e.newPath)) {
      problems.push(`${at}: bytes are not ${extFormat(e.newPath)} (${isHeif(bytes) ? "HEIF" : (meta?.format ?? "unknown")})`);
      continue;
    }
    const scan = scanMeta(bytes);
    if (scan.exif || scan.xmp || scan.unknown.length) problems.push(`${at}: picture still carries metadata (${[scan.exif && "EXIF", scan.gps && "GPS", scan.xmp && "XMP", ...scan.unknown].filter(Boolean).join(", ")})`);
  }
  return problems;
}

/** Runs the check on a range of a trusted checkout (git read-only, arguments, no shell). */
export async function checkGitRange(repo: string, base: string, head: string): Promise<string[]> {
  for (const ref of [base, head]) if (!/^[0-9a-f]{40}$/.test(ref)) throw new Error(`not a full commit id: ${ref}`);
  const { stdout } = await run("git", ["-C", repo, "diff", "--raw", "-z", "-M", "--no-abbrev", base, head], { maxBuffer: 64 * 1024 * 1024 });
  const readBlob = async (id: string) => (await run("git", ["-C", repo, "cat-file", "blob", id], { encoding: "buffer", maxBuffer: MAX_PICTURE_BYTES + 1024 * 1024 })).stdout as Buffer;
  return checkCmsDiff(parseRawDiff(stdout), readBlob);
}

if (process.argv[1] && /cms-diff-check\.ts$/.test(process.argv[1])) {
  const [repo, base, head] = process.argv.slice(2);
  if (!repo || !base || !head) {
    console.error("usage: cms-diff-check.ts <trusted checkout> <base sha> <head sha>");
    process.exit(2);
  }
  checkGitRange(repo, base, head).then(
    (problems) => {
      for (const p of problems) console.log(`REFUSED ${p}`);
      console.log(problems.length ? `${problems.length} problem(s)` : "OK: content and pictures only");
      process.exit(problems.length ? 1 : 0);
    },
    (e: unknown) => {
      console.error(String(e));
      process.exit(2);
    },
  );
}
