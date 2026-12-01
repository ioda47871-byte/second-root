#!/usr/bin/env bash
# Codex reviewer prototype (Crosswalk task #ht9cb3, R-04): put one reviewed release in place — DESIGN ONLY here.
#
#   sudo bash /root/sr-capture-admin/scripts/codex-review/install.sh <40-hex commit>
#   sudo bash /root/sr-capture-admin/scripts/codex-review/install.sh --rollback <40-hex commit>
#
# PROTOTYPE. Not run on any machine by this change; the owner's later gate (G4) decides that.
#
# Trust starts outside this script: the owner reads the 40-hex SHA of the approved develop commit on GitHub and
# passes it here; the root-only admin clone must already be at exactly that commit. Every release file is taken
# from the git objects of that commit (never the working tree) and must match MANIFEST.sha256 of that same commit,
# which was reviewed in the PR together with the files. The Codex binary must match the "@codex" line (the value
# imagefirst-autorun-setup.sh already pins) and is copied execute-only (0711).
# Releases are new directories (staged, then renamed); /etc/sr-codex-review/current names the active one and is
# replaced atomically. Old releases are kept, so --rollback only verifies an existing release and points current
# back at it. Nothing is ever deleted except this run's own staging directory.
# Tests set SR_REVIEW_TEST_ROOT (a temp directory standing for /), SR_REVIEW_TEST_CLONE and SR_REVIEW_TEST_CODEX.
set -uo pipefail
umask 022
export LC_ALL=C

R="${SR_REVIEW_TEST_ROOT:-}"
die() { printf 'INSTALL_STOP %s\n' "$1" >&2; [ -n "${STAGE:-}" ] && [ -d "$STAGE" ] && rm -rf -- "$STAGE"; exit "${2:-20}"; }

if [ -z "$R" ]; then
  [ "$(id -u)" = 0 ] || die NOT_ROOT
  OWNER=0
  CLONE=/root/sr-capture-admin
  CODEX_SRC=/usr/local/lib/node_modules/@openai/codex/node_modules/@openai/codex-linux-x64/vendor/x86_64-unknown-linux-musl/bin/codex
else
  case "$R" in /*) ;; *) die TEST_ROOT_NOT_ABSOLUTE ;; esac
  OWNER="$(id -u)"
  CLONE="${SR_REVIEW_TEST_CLONE:?}"
  CODEX_SRC="${SR_REVIEW_TEST_CODEX:?}"
fi
ETC="$R/etc/sr-codex-review"
LIB="$R/usr/local/lib/sr-codex-review"
# read-only plumbing only; no hooks, no fsmonitor, no config from the clone can run code
GIT=(git -c core.hooksPath=/dev/null -c core.fsmonitor=false -c protocol.allow=never -C "$CLONE")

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

sha_of() { local s; s="$(sha256sum -- "$1")" || die "HASH"; printf '%s' "${s%% *}"; }

ensure_dir() { # create (0755, owned by the caller) when missing, then require it trusted
  [ -e "$1" ] || mkdir -p -m 0755 -- "$1" || die "MKDIR"
  trusted_dir "$1"
}

set_current() {
  local tmp
  tmp="$(mktemp -- "$ETC/.current.XXXXXXXX")" || die "TMP"
  printf '%s\n' "$1" >"$tmp" || die "WRITE"
  chmod 0644 -- "$tmp" || die "WRITE"
  mv -T -- "$tmp" "$ETC/current" || die "WRITE"
}

# check a release directory against a manifest text; prints the number of entries checked
check_release() {
  local dir="$1" manifest="$2" n=0 line sum rel
  while IFS= read -r line; do
    [[ "$line" =~ ^([0-9a-f]{64})\ \ ([A-Za-z0-9@._/-]+)$ ]] || die "MANIFEST_SYNTAX"
    sum="${BASH_REMATCH[1]}"; rel="${BASH_REMATCH[2]}"
    case "$rel" in *..*|/*) die "MANIFEST_SYNTAX" ;; esac
    [ "$rel" = "@codex" ] && rel=codex
    [ -f "$dir/$rel" ] && [ ! -L "$dir/$rel" ] || die "RELEASE_FILE_MISSING"
    [ "$(sha_of "$dir/$rel")" = "$sum" ] || die "RELEASE_HASH_MISMATCH"
    n=$((n + 1))
  done <<<"$manifest"
  printf '%s' "$n"
}

case "${1:-}" in
  --rollback) MODE=rollback; SHA="${2:-}" ;;
  *) MODE=install; SHA="${1:-}" ;;
esac
[[ "$SHA" =~ ^[0-9a-f]{40}$ ]] || die "USAGE"
ensure_dir "$ETC"
ensure_dir "$LIB"
ensure_dir "$LIB/releases"

if [ "$MODE" = rollback ]; then
  [ -d "$LIB/releases/$SHA" ] && [ ! -L "$LIB/releases/$SHA" ] || die "NO_SUCH_RELEASE"
  trusted_dir "$LIB/releases/$SHA"
  [ -f "$ETC/manifest-$SHA" ] && [ ! -L "$ETC/manifest-$SHA" ] || die "NO_MANIFEST"
  n="$(check_release "$LIB/releases/$SHA" "$(cat -- "$ETC/manifest-$SHA")")" || exit 20
  set_current "$SHA"
  printf 'ROLLBACK_OK %s %s\n' "$SHA" "$n"
  exit 0
fi

trusted_dir "$CLONE"
head="$("${GIT[@]}" rev-parse --verify HEAD 2>/dev/null)" || die "CLONE_UNREADABLE"
[ "$head" = "$SHA" ] || die "CLONE_NOT_AT_SHA"
manifest="$("${GIT[@]}" cat-file blob "$SHA:scripts/codex-review/MANIFEST.sha256" 2>/dev/null)" || die "NO_MANIFEST"

STAGE="$(mktemp -d -- "$LIB/releases/.stage-$SHA.XXXXXXXX")" || die "TMP"
chmod 0755 -- "$STAGE" || die "STAGE"
while IFS= read -r line; do
  [[ "$line" =~ ^([0-9a-f]{64})\ \ ([A-Za-z0-9@._/-]+)$ ]] || die "MANIFEST_SYNTAX"
  sum="${BASH_REMATCH[1]}"; rel="${BASH_REMATCH[2]}"
  case "$rel" in *..*|/*) die "MANIFEST_SYNTAX" ;; esac
  if [ "$rel" = "@codex" ]; then
    [ -f "$CODEX_SRC" ] && [ ! -L "$CODEX_SRC" ] || die "CODEX_MISSING"
    trusted_dir "$(dirname -- "$CODEX_SRC")"
    [ "$(sha_of "$CODEX_SRC")" = "$sum" ] || die "CODEX_HASH_MISMATCH"
    cp -- "$CODEX_SRC" "$STAGE/codex" || die "COPY"
    chmod 0711 -- "$STAGE/codex" || die "COPY"
    [ "$(sha_of "$STAGE/codex")" = "$sum" ] || die "CODEX_HASH_MISMATCH"
    continue
  fi
  mkdir -p -m 0755 -- "$STAGE/$(dirname -- "$rel")" || die "STAGE"
  "${GIT[@]}" cat-file blob "$SHA:scripts/codex-review/$rel" >"$STAGE/$rel" 2>/dev/null || die "BLOB_MISSING"
  chmod 0644 -- "$STAGE/$rel" || die "STAGE"
  [ "$(sha_of "$STAGE/$rel")" = "$sum" ] || die "BLOB_HASH_MISMATCH"
done <<<"$manifest"

if [ -e "$LIB/releases/$SHA" ] || [ -L "$LIB/releases/$SHA" ]; then
  # the same commit installed before: keep it only when it is byte for byte what this commit holds
  trusted_dir "$LIB/releases/$SHA"
  n="$(check_release "$LIB/releases/$SHA" "$manifest")" || exit 20
  rm -rf -- "$STAGE"; STAGE=""
else
  mv -T -- "$STAGE" "$LIB/releases/$SHA" || die "RENAME"
  STAGE=""
  n="$(check_release "$LIB/releases/$SHA" "$manifest")" || exit 20
fi
tmp="$(mktemp -- "$ETC/.manifest.XXXXXXXX")" || die "TMP"
printf '%s\n' "$manifest" >"$tmp" && chmod 0644 -- "$tmp" && mv -T -- "$tmp" "$ETC/manifest-$SHA" || die "WRITE"
set_current "$SHA"
printf 'INSTALL_OK %s %s\n' "$SHA" "$n"
