#!/usr/bin/env bash
# Codex reviewer prototype (Crosswalk task #ht9cb3): the owner's only entry point (root).
#
#   sudo bash /usr/local/lib/sr-codex-review/releases/<sha>/launch.sh verify
#   sudo bash .../launch.sh set-key ro|out          hidden input from the terminal; refuses to overwrite
#   sudo bash .../launch.sh plan <task-id>          print what a run would be (nothing is started or written)
#   sudo bash .../launch.sh run <task-id>           PROTOTYPE: always refuses (PROTOTYPE_NO_RUN)
#   sudo bash .../launch.sh recover                 clear the marker of a run that ended abnormally, only when
#                                                   no reviewer process and no reviewer unit is left
#
# PROTOTYPE. Nothing is installed; no unit, timer or existing script calls this. `run` is disabled on purpose:
# real runs need the later gates (T2-T5, separate approvals).
#
# Fail closed: every check is explicit and ends the script with a code on failure; nothing after it runs.
# Output is codes only: never a key, a key's length, or file contents.
# Tests set SR_REVIEW_TEST_ROOT (a temp directory standing for /) and run as an ordinary user; then the expected
# owner is that user instead of root and set-key reads stdin without a terminal.
set -uo pipefail
umask 077
export LC_ALL=C

R="${SR_REVIEW_TEST_ROOT:-}"
die() { printf 'LAUNCH_STOP %s\n' "$1" >&2; exit "${2:-20}"; }

if [ -z "$R" ]; then
  [ "$(id -u)" = 0 ] || die NOT_ROOT
  OWNER=0
else
  case "$R" in /*) ;; *) die TEST_ROOT_NOT_ABSOLUTE ;; esac
  OWNER="$(id -u)"
fi
ETC="$R/etc/sr-codex-review"
LIB="$R/usr/local/lib/sr-codex-review"
STATE="$R/var/lib/sr-codex-review"

# every directory from $1 up to / exists, is no symlink, is owned by OWNER or root, and nobody else may write it
# (a sticky directory such as /tmp is accepted only as an ancestor)
trusted_dir() {
  local p="$1" st mode uid
  while :; do
    [ -d "$p" ] && [ ! -L "$p" ] || die "UNTRUSTED_PATH"
    st="$(stat -c '%a %u' -- "$p")" || die "UNTRUSTED_PATH"
    mode="${st% *}"; uid="${st#* }"
    [ "$uid" = "$OWNER" ] || [ "$uid" = 0 ] || die "UNTRUSTED_PATH"
    if [ $(( 8#$mode & 8#022 )) -ne 0 ] && [ $(( 8#$mode & 8#1000 )) -eq 0 ]; then die "UNTRUSTED_PATH"; fi
    [ "$p" = / ] && return 0
    p="$(dirname -- "$p")"
  done
}

# a regular file (no symlink), owned by OWNER or root, not writable by others, with the expected SHA-256
trusted_file() {
  local f="$1" want="$2" st mode uid got
  [ -f "$f" ] && [ ! -L "$f" ] || die "UNTRUSTED_FILE"
  trusted_dir "$(dirname -- "$f")"
  st="$(stat -c '%a %u' -- "$f")" || die "UNTRUSTED_FILE"
  mode="${st% *}"; uid="${st#* }"
  [ "$uid" = "$OWNER" ] || [ "$uid" = 0 ] || die "UNTRUSTED_FILE"
  [ $(( 8#$mode & 8#022 )) -eq 0 ] || die "UNTRUSTED_FILE"
  got="$(sha256sum -- "$f")" || die "UNTRUSTED_FILE"
  [ "${got%% *}" = "$want" ] || die "HASH_MISMATCH"
}

current_release() {
  local cur
  trusted_dir "$ETC"
  [ -f "$ETC/current" ] && [ ! -L "$ETC/current" ] || die "NO_CURRENT_RELEASE"
  cur="$(head -c 64 -- "$ETC/current")"
  [[ "$cur" =~ ^[0-9a-f]{40}$ ]] || die "BAD_CURRENT_RELEASE"
  SHA="$cur"
  REL="$LIB/releases/$SHA"
  MAN="$ETC/manifest-$SHA"
  trusted_dir "$REL"
  [ -f "$MAN" ] && [ ! -L "$MAN" ] || die "NO_MANIFEST"
}

cmd_verify() {
  current_release
  local n=0 sum rel line
  while IFS= read -r line; do
    [[ "$line" =~ ^([0-9a-f]{64})\ \ ([A-Za-z0-9@._/-]+)$ ]] || die "MANIFEST_SYNTAX"
    sum="${BASH_REMATCH[1]}"; rel="${BASH_REMATCH[2]}"
    case "$rel" in *..*|/*) die "MANIFEST_SYNTAX" ;; esac
    if [ "$rel" = "@codex" ]; then
      trusted_file "$REL/codex" "$sum"
      [ "$(stat -c '%a' -- "$REL/codex")" = 711 ] || die "CODEX_MODE"
    else
      trusted_file "$REL/$rel" "$sum"
    fi
    n=$((n + 1))
  done <"$MAN"
  [ "$n" -ge 2 ] || die "MANIFEST_EMPTY"
  printf 'VERIFY_OK %s %s\n' "$SHA" "$n"
}

cmd_set_key() {
  local label="${1:-}" dir target key tmp
  case "$label" in ro|out) ;; *) die "USAGE" ;; esac
  dir="$STATE/gw-secrets"
  trusted_dir "$dir"
  target="$dir/cw-$label"
  [ ! -e "$target" ] && [ ! -L "$target" ] || die "KEY_EXISTS"
  if [ -z "$R" ]; then
    [ -t 0 ] || die "NOT_A_TERMINAL"
    printf 'Crosswalk %s key (input hidden): ' "$label" >&2
  fi
  set +x
  IFS= read -rs key || die "NO_INPUT"
  [ -z "$R" ] && printf '\n' >&2
  [[ "$key" =~ ^cwa_[A-Za-z0-9_-]{16,200}$ ]] || { key=""; die "KEY_FORMAT"; }
  tmp="$(mktemp -- "$dir/.cw-$label.XXXXXXXX")" || { key=""; die "TMP"; }
  # printf is a builtin: the key never appears in any process's argv
  if ! printf '%s' "$key" >"$tmp"; then key=""; rm -f -- "$tmp"; die "WRITE"; fi
  key=""
  sync -- "$tmp" 2>/dev/null || true
  if ! mv -n -T -- "$tmp" "$target" || [ -e "$tmp" ]; then rm -f -- "$tmp"; die "KEY_EXISTS"; fi
  printf 'KEY_STORED %s\n' "$label"
}

cmd_plan() {
  local task="${1:-}" run_id
  [[ "$task" =~ ^[a-z0-9]{4,16}$ ]] || die "USAGE"
  cmd_verify >/dev/null
  run_id="$(date -u +%Y%m%dT%H%M%SZ)-$(head -c 4 /dev/urandom | od -An -tx1 | tr -d ' \n')"
  if [ -n "$R" ]; then
    /usr/bin/python3 -I "$REL/plan.py" --release "$REL" --run-id "$run_id" --task "$task" \
      --test-root "$R" --test-uids "${SR_REVIEW_TEST_UIDS:-}" || die "PLAN"
  else
    /usr/bin/python3 -I "$REL/plan.py" --release "$REL" --run-id "$run_id" --task "$task" || die "PLAN"
  fi
}

cmd_recover() {
  local marker="$STATE/active" u rc units
  trusted_dir "$STATE"
  [ -e "$marker" ] || [ -L "$marker" ] || { printf 'RECOVER_NOTHING\n'; return 0; }
  if [ -z "$R" ]; then
    for u in sr-codexreview sr-codexreview-gw; do
      # pgrep: 1 = none (the only answer that lets recover go on), 0 = a process, 2+ = cannot tell
      pgrep -u "$u" >/dev/null 2>&1; rc=$?
      [ "$rc" -eq 1 ] || die "REVIEWER_PROCESS_LEFT_OR_UNKNOWN" 10
    done
    units="$(systemctl list-units --all --plain --no-legend 'sr-codex-review-*' 2>/dev/null)" || die "UNITS_UNKNOWN" 10
    [ -z "$units" ] || die "REVIEWER_UNIT_LEFT" 10
  elif [ -n "${SR_REVIEW_TEST_BUSY:-}" ]; then
    die "REVIEWER_PROCESS_LEFT_OR_UNKNOWN" 10
  fi
  rm -f -- "$marker" || die "RECOVER_FAILED"
  printf 'RECOVER_OK\n'
}

case "${1:-}" in
  verify) cmd_verify ;;
  set-key) cmd_set_key "${2:-}" ;;
  plan) cmd_plan "${2:-}" ;;
  run) die "PROTOTYPE_NO_RUN" ;;
  recover) cmd_recover ;;
  *) die "USAGE" ;;
esac
