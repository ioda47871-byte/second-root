/**
 * Renders the hearing admin PROTOTYPE (docs/design/hearing-admin-ui.md §6) as static HTML files from FICTIONAL
 * records only. Local, offline, read-only:
 *
 *   npx tsx scripts/hearing/admin-prototype.ts --out <dir>
 *
 *   - The records are built in memory from tests/unit/hearing/fixtures (CASEF-…). No store is read: this script never
 *     opens ~/second-root-business or any SR_BUSINESS_ROOT, and takes no --root.
 *   - --out is required and must not exist yet, or be an empty real directory (not a symlink). It is refused inside a
 *     git work tree (the repo, so nothing is committed by accident), under ~/sr-runs, at $HOME itself, and under the
 *     private store (~/second-root-business or SR_BUSINESS_ROOT). Paths are compared after resolving symlinks.
 *   - Each page is created exclusively (flag "wx"): an existing file or a planted symlink is never followed or replaced.
 *   - The pages have no script and no network (CSP default-src 'none'); every write control is disabled.
 *   - Nothing is served or deployed. Open index.html in a browser from the file system.
 * Exit 0 ok, 1 refused, 2 usage.
 */
import { existsSync, lstatSync, mkdirSync, readdirSync, realpathSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve, sep } from "node:path";
import { assertRootAllowed, LedgerError } from "../../lib/case-ledger/store";
import { renderPrototype } from "../../lib/hearing/admin/html";
import { fictionalAdminCases } from "../../tests/unit/hearing/fixtures/fictional-admin";

const NOW = "2026-12-08T12:00:00Z";

/** The real path of p, or of its nearest existing ancestor with the rest appended (p may not exist yet). */
function realOrSelf(p: string): string {
  const abs = resolve(p);
  if (existsSync(abs)) return realpathSync(abs);
  const parent = dirname(abs);
  return parent === abs ? abs : join(realOrSelf(parent), abs.slice(parent.length + (parent.endsWith(sep) ? 0 : 1)));
}
const inside = (child: string, parent: string) => child === parent || child.startsWith(parent.endsWith(sep) ? parent : parent + sep);

function outDir(argv: string[]): string {
  const i = argv.indexOf("--out");
  const v = i >= 0 ? argv[i + 1] : undefined;
  if (!v) {
    console.error("usage: npx tsx scripts/hearing/admin-prototype.ts --out <dir>");
    process.exit(2);
  }
  const given = resolve(v);
  const abs = assertRootAllowed(given);
  const privateRoots = [join(homedir(), "second-root-business"), process.env.SR_BUSINESS_ROOT].filter((x): x is string => !!x).map(realOrSelf);
  for (const p of privateRoots) if (inside(abs, p) || inside(realOrSelf(given), p)) throw new LedgerError("OUT_IN_PRIVATE_STORE");
  if (existsSync(given) || lstatExists(given)) {
    const st = lstatSync(given);
    if (st.isSymbolicLink() || !st.isDirectory()) throw new LedgerError("OUT_NOT_A_PLAIN_DIRECTORY");
    if (readdirSync(given).length) throw new LedgerError("OUT_NOT_EMPTY");
  }
  return given;
}
function lstatExists(p: string): boolean {
  try {
    lstatSync(p);
    return true;
  } catch {
    return false;
  }
}

try {
  const dir = outDir(process.argv.slice(2));
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const pages = renderPrototype(fictionalAdminCases(), NOW);
  for (const [name, html] of pages) {
    try {
      writeFileSync(join(dir, name), html, { mode: 0o600, flag: "wx" });
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "EEXIST") throw new LedgerError("OUT_FILE_EXISTS", [{ code: "OUT_FILE_EXISTS", path: name }]);
      throw e;
    }
  }
  console.log(`wrote ${pages.size} pages to ${dir}`);
  for (const name of pages.keys()) console.log(`  ${join(dir, name)}`);
} catch (e) {
  if (e instanceof LedgerError) {
    console.error(`refused: ${e.message}`);
    process.exitCode = 1;
  } else throw e;
}
