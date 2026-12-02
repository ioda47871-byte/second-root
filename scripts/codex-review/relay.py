#!/usr/bin/python3 -I
"""Codex reviewer prototype (Crosswalk task #ht9cb3): stdio <-> gateway socket relay.

    relay.py --fd N

PROTOTYPE. Codex starts this as its only MCP server (stdio transport); N is the payload end of the socketpair the
guardian made and Codex inherited (sealed processes cannot close inherited lock descriptors, and this one is passed
the same way). It copies bytes both ways and nothing else: no parsing, no network, no files. A line longer than
MAX_LINE ends it. It exits when either side closes.
"""
from __future__ import annotations

import os
import select
import stat
import sys

MAX_LINE = 256 * 1024


def say(code: str) -> None:
    sys.stderr.write(f"RELAY {code}\n")
    sys.stderr.flush()


def write_all(fd: int, data: bytes) -> None:
    view = memoryview(data)
    while view:
        n = os.write(fd, view)
        view = view[n:]


def main(argv: list[str]) -> int:
    if len(argv) != 2 or argv[0] != "--fd" or not argv[1].isdigit():
        say("USAGE")
        return 20
    sock = int(argv[1])
    try:
        if not stat.S_ISSOCK(os.fstat(sock).st_mode):
            say("NOT_A_SOCKET")
            return 20
    except OSError:
        say("FD_NOT_OPEN")
        return 20
    stdin, stdout = sys.stdin.fileno(), sys.stdout.fileno()
    pending = {stdin: b"", sock: b""}
    while True:
        r, _, _ = select.select([stdin, sock], [], [])
        for src in r:
            data = os.read(src, 65536)
            if not data:
                return 0
            pending[src] += data
            if len(pending[src]) > MAX_LINE and b"\n" not in pending[src]:
                say("LINE_TOO_LONG")
                return 30
            cut = pending[src].rfind(b"\n") + 1
            if cut:
                write_all(sock if src == stdin else stdout, pending[src][:cut])
                pending[src] = pending[src][cut:]


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
