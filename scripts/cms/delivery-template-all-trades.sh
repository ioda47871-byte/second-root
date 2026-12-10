#!/usr/bin/env bash
# DEV-380 F3 (2026-12-10): the delivery repository's own tests for EVERY trade, one after another, each export with its
# OWN pinned dependencies (npm ci). A local tool for the owner's WSL and for reviews; CI runs the same suites with
# Second Root's installed dependencies in tests/unit/experiments/pages-cms-template-suite.test.ts.
#
#   bash scripts/cms/delivery-template-all-trades.sh <output dir that does not exist yet>
#
# For each expected trade: export (export-delivery.ts) → npm ci → npm run build → npm test (node --test), serially.
# Safety (review #hwb26g T1): the output folder must not exist (it is created; nothing is ever deleted); every path is
# passed as an argument, never spliced into a command string. Fails when the trades in SHOP_SITES are not exactly the
# expected ones, when any step of any trade fails, or when a trade's counts are not exactly tests = pass = EXPECTED_TESTS
# with fail = skipped = todo = cancelled = 0. Logs and a one-line summary per trade go to <output dir>/logs.
set -uo pipefail
EXPECTED_TRADES="auto bakery cafe"
EXPECTED_TESTS=11
OUT=${1:?usage: delivery-template-all-trades.sh <output dir that does not exist yet>}
case "$OUT" in /*) ;; *) OUT="$PWD/$OUT" ;; esac
[ -e "$OUT" ] && { echo "refusing: $OUT already exists (give a new folder; nothing is deleted)"; exit 2; }
mkdir -p -- "$OUT/logs" || exit 2
ROOT=$(cd -- "$(dirname -- "$0")/../.." && pwd)

found=$(cd -- "$ROOT" && npx tsx -e 'import("./experiments/pages-cms/shop-site").then((m) => console.log(m.SHOP_SITES.map((s) => s.id).sort().join(" ")))')
echo "trades: $found" | tee "$OUT/logs/summary.txt"
[ "$found" = "$EXPECTED_TRADES" ] || { echo "SHOP_SITES ($found) is not the expected trades ($EXPECTED_TRADES)" | tee -a "$OUT/logs/summary.txt"; exit 1; }

rc=0
for s in $EXPECTED_TRADES; do
  d="$OUT/$s"
  mkdir -- "$d" || { rc=1; continue; }
  run() { # log name, then the command (run as given: no string splicing)
    local name=$1; shift
    if ! "$@" > "$OUT/logs/$name-$s.log" 2>&1; then echo "$s: $name FAILED (logs/$name-$s.log)" | tee -a "$OUT/logs/summary.txt"; return 1; fi
  }
  run export env -C "$ROOT" npx tsx experiments/pages-cms/export-delivery.ts --out "$d" --site "$s" || { rc=1; continue; }
  run npm-ci env -C "$d" npm ci --no-audit --no-fund || { rc=1; continue; }
  run build env -C "$d" npm run build || rc=1
  run test env -C "$d" npm test; t=$?
  log="$OUT/logs/test-$s.log"
  count() { grep -E "^# $1 [0-9]+$" "$log" | awk '{print $3}' | tail -1; }
  tests=$(count tests); pass=$(count pass); fail=$(count fail); skipped=$(count skipped); todo=$(count todo); cancelled=$(count cancelled)
  echo "$s: tests=${tests:-?} pass=${pass:-?} fail=${fail:-?} skipped=${skipped:-?} todo=${todo:-?} cancelled=${cancelled:-?} exit=$t" | tee -a "$OUT/logs/summary.txt"
  if [ "$t" -ne 0 ] || [ "${tests:-}" != "$EXPECTED_TESTS" ] || [ "${pass:-}" != "$EXPECTED_TESTS" ] || [ "${fail:-}" != 0 ] || [ "${skipped:-}" != 0 ] || [ "${todo:-}" != 0 ] || [ "${cancelled:-}" != 0 ]; then
    echo "$s: NOT exactly $EXPECTED_TESTS passed with 0 failed / skipped / todo / cancelled" | tee -a "$OUT/logs/summary.txt"
    rc=1
  fi
done
exit $rc
