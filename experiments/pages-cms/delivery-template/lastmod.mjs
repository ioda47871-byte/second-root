// SEO (sitemap lastmod): each work's last commit date (YYYY-MM-DD) from git, read-only. No dependencies.
//
// Only when <root> is itself the top of a full (not shallow) clone: a shallow clone would date every file to the latest
// commit, which would be an invented date, so lastmod is then left out (the sitemap is valid without it). No git, a
// folder inside another repository, or anything unexpected: no lastmod. Keys are the works' ids (read from each file).
import { execFile } from "node:child_process";
import { readdir, readFile, realpath } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";

export async function workLastmod(root) {
  const git = (args) => promisify(execFile)("git", ["-C", root, ...args]).then((r) => r.stdout.trim(), () => null);
  const top = await git(["rev-parse", "--show-toplevel"]);
  if (!top || (await realpath(top).catch(() => null)) !== (await realpath(root).catch(() => root))) return {};
  if ((await git(["rev-parse", "--is-shallow-repository"])) !== "false") return {};
  const out = {};
  const dir = join(root, "content", "works");
  for (const name of (await readdir(dir).catch(() => [])).filter((n) => n.endsWith(".json")).sort()) {
    let id;
    try {
      id = JSON.parse(await readFile(join(dir, name), "utf8")).id;
    } catch {
      continue;
    }
    const day = await git(["log", "-1", "--format=%cs", "--", `content/works/${name}`]);
    if (typeof id === "string" && day && /^\d{4}-\d{2}-\d{2}$/.test(day)) out[id] = day;
  }
  return out;
}
