#!/usr/bin/python3 -I
"""Codex reviewer prototype (Crosswalk task #ht9cb3, R-04): the release manifest.

    manifest.py --print     the manifest these files should have (stdout)
    manifest.py --check     exit 0 when MANIFEST.sha256 equals --print, else 1 (a unit test runs this)

MANIFEST.sha256 lists every file a release holds and the SHA-256 it must have, plus the Codex binary as "@codex".
It is reviewed in the PR with the files it names. install.sh copies a release only from the git objects of the
commit the owner names (never the working tree) and only when every file matches this list, so the trust starts at
the owner-approved commit and the PR review, not at a hash a file computes of itself. The "@codex" value is the one
imagefirst-autorun-setup.sh already pins (a test checks the two agree).
"""
from __future__ import annotations

import hashlib
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
RELEASE_FILES = [
    "guardian.py",
    "gateway.py",
    "relay.py",
    "seal_exec.py",
    "plan.py",
    "launch.sh",
    "config/config.toml",
    "config/config-login.toml",
    "config/requirements.toml",
    "config/AGENTS.md",
    "config/test-prompt.md",
]
CODEX_SHA256 = "d2752c52353401f7f6efbfcea68796f4f7a3d3e4769f5d1da53fa49d4856b72f"  # @openai/codex 0.159.0 linux-x64


def expected() -> str:
    lines = []
    for rel in RELEASE_FILES:
        with open(os.path.join(HERE, rel), "rb") as f:
            lines.append(f"{hashlib.sha256(f.read()).hexdigest()}  {rel}")
    lines.append(f"{CODEX_SHA256}  @codex")
    return "\n".join(lines) + "\n"


def main(argv: list[str]) -> int:
    if argv == ["--print"]:
        sys.stdout.write(expected())
        return 0
    if argv == ["--check"]:
        with open(os.path.join(HERE, "MANIFEST.sha256")) as f:
            ok = f.read() == expected()
        sys.stdout.write("MANIFEST_OK\n" if ok else "MANIFEST_STALE\n")
        return 0 if ok else 1
    sys.stderr.write("usage: manifest.py --print | --check\n")
    return 2


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
