#!/usr/bin/env bash
# DEV-380 F3 (2026-12-10): the delivery repository's own tests, for EVERY trade, one after another.
# Second Root's unit tests check that a delivery repository is exported, never that its own tests pass; until now the
# template tests ran by hand and only for the car shop, so the bakery's and café's six failures went unnoticed.
#
#   bash scripts/cms/delivery-template-all-trades.sh <empty work dir>
#
# For each trade in SHOP_SITES: export (export-delivery.ts) → npm ci → npm run build → npm test (node --test).
# Serial (one npm ci / build / test at a time: the CI runner and the owner's WSL are small). Fails when any step of any
# trade fails, when a run reports a skipped / todo / cancelled test, or when a trade runs fewer tests than MIN_TESTS
# (a test silently removed). Logs and a one-line summary per trade go to <work dir>/logs (CI uploads them).
set -uo pipefail
OUT=${1:?usage: delivery-template-all-trades.sh <empty work dir>}
MIN_TESTS=10
ROOT=$(cd "$(dirname "$0")/../.." && pwd)
mkdir -p "$OUT/logs"
TRADES=$(cd "$ROOT" && npx tsx -e 'import("./experiments/pages-cms/shop-site").then((m) => console.log(m.SHOP_SITES.map((s) => s.id).join(" ")))')
[ -n "$TRADES" ] || { echo "no trades found"; exit 1; }
echo "trades: $TRADES" | tee "$OUT/logs/summary.txt"
rc=0
for s in $TRADES; do
  d="$OUT/$s"
  rm -rf "$d" && mkdir -p "$d"
  step() { # name, command...
    local name=$1; shift
    if ! "$@" > "$OUT/logs/$name-$s.log" 2>&1; then echo "$s: $name FAILED (logs/$name-$s.log)" | tee -a "$OUT/logs/summary.txt"; return 1; fi
  }
  step export bash -c "cd '$ROOT' && npx tsx experiments/pages-cms/export-delivery.ts --out '$d' --site '$s'" || { rc=1; continue; }
  step npm-ci bash -c "cd '$d' && npm ci --no-audit --no-fund" || { rc=1; continue; }
  step build bash -c "cd '$d' && npm run build" || rc=1
  step test bash -c "cd '$d' && npm test"; t=$?
  log="$OUT/logs/test-$s.log"
  count() { grep -E "^# $1 " "$log" | awk '{print $3}' | tail -1; }
  tests=$(count tests); pass=$(count pass); fail=$(count fail); skipped=$(count skipped); todo=$(count todo); cancelled=$(count cancelled)
  echo "$s: tests=${tests:-?} pass=${pass:-?} fail=${fail:-?} skipped=${skipped:-?} todo=${todo:-?} cancelled=${cancelled:-?} exit=$t" | tee -a "$OUT/logs/summary.txt"
  [ "$t" -eq 0 ] || rc=1
  for n in "${skipped:-x}" "${todo:-x}" "${cancelled:-x}"; do [ "$n" = "0" ] || { echo "$s: a skipped / todo / cancelled test, or no count" | tee -a "$OUT/logs/summary.txt"; rc=1; break; }; done
  [ "${tests:-0}" -ge "$MIN_TESTS" ] 2>/dev/null || { echo "$s: fewer than $MIN_TESTS tests ran" | tee -a "$OUT/logs/summary.txt"; rc=1; }
done
[ -n "${GITHUB_STEP_SUMMARY:-}" ] && { echo '```'; cat "$OUT/logs/summary.txt"; echo '```'; } >> "$GITHUB_STEP_SUMMARY"
exit $rc
