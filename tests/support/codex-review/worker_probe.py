#!/usr/bin/python3 -I
"""Dummy worker lock-taker for the guardian tests — T0 only. Touches only the dummy lock files it is given.

    worker_probe.py once <autostart.lock> <cycle.lock>
        open both exactly as imagefirst-pilot.sh / imagefirst-autostart.sh do (`exec 9>autostart.lock`,
        `exec 8>>cycle.lock`, `flock -n`), print GOT or BUSY, release at once.
    worker_probe.py watch <autostart.lock> <cycle.lock> <pid-dir> <timeout-sec>
        repeat `once` every few ms until it gets both locks while no payload process (a pid file in <pid-dir>
        whose process is alive and not a zombie) exists. Any time it gets the locks while a payload process is
        alive is a VIOLATION. Prints one JSON line: attempts, busy, violations, got_after_ms.
"""
import fcntl
import json
import os
import sys
import time


def take(autostart: str, cycle: str) -> bool:
    a = os.open(autostart, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o644)  # exec 9>
    try:
        try:
            fcntl.flock(a, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            return False
        c = os.open(cycle, os.O_WRONLY | os.O_CREAT | os.O_APPEND, 0o644)  # exec 8>>
        try:
            try:
                fcntl.flock(c, fcntl.LOCK_EX | fcntl.LOCK_NB)
            except BlockingIOError:
                return False
            return True
        finally:
            os.close(c)
    finally:
        os.close(a)


def alive(piddir: str) -> list[int]:
    out = []
    for name in os.listdir(piddir):
        if not name.startswith("pid-"):
            continue
        pid = int(name[4:])
        try:
            with open(f"/proc/{pid}/stat") as f:
                state = f.read().rsplit(")", 1)[1].split()[0]
        except OSError:
            continue
        if state not in ("Z", "X"):
            out.append(pid)
    return out


def main() -> int:
    mode = sys.argv[1]
    if mode == "once":
        print("GOT" if take(sys.argv[2], sys.argv[3]) else "BUSY")
        return 0
    autostart, cycle, piddir, timeout = sys.argv[2], sys.argv[3], sys.argv[4], float(sys.argv[5])
    start = time.monotonic()
    attempts = busy = violations = 0
    while time.monotonic() - start < timeout:
        attempts += 1
        got = take(autostart, cycle)
        after = alive(piddir)
        if got and after:
            # a process in the middle of exiting has already closed its descriptors but is not a zombie yet;
            # one that is still alive 50 ms later was alive while the worker held the locks: a violation
            time.sleep(0.05)
            after = alive(piddir)
        if got:
            if after:
                violations += 1
            else:
                print(json.dumps({"attempts": attempts, "busy": busy, "violations": violations,
                                  "got_after_ms": int((time.monotonic() - start) * 1000)}))
                return 0
        else:
            busy += 1
        time.sleep(0.002)
    print(json.dumps({"attempts": attempts, "busy": busy, "violations": violations, "got_after_ms": None}))
    return 1


if __name__ == "__main__":
    sys.exit(main())
