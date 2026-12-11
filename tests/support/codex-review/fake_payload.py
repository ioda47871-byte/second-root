#!/usr/bin/python3 -I
"""Fake payload for the guardian tests — T0 only. Never a real Codex, never a network call.

    fake_payload.py <pid-dir> <mode> [seconds]

Writes its pid (and any grandchild's) to <pid-dir>, then behaves per mode:
  sleep          sleep, exit 0
  fail           exit 3 at once
  grandchild     double-fork a grandchild into a new session that outlives this process (sleep seconds*2)
  ignore-term    ignore SIGTERM and sleep
  close-fds      try to close every inherited descriptor >= 3 (as an unsealed program could), then sleep
  report-fds     write the inherited descriptor numbers that are regular files or sockets to <pid-dir>/fds-<pid>
  try-unlock     try flock(LOCK_UN), close, dup2-over on every inherited regular-file descriptor; write results
"""
import fcntl
import os
import signal
import stat
import sys
import time


def inherited() -> list[int]:
    out = []
    for name in os.listdir("/proc/self/fd"):
        fd = int(name)
        if fd < 3:
            continue
        try:
            st = os.fstat(fd)
        except OSError:
            continue
        if stat.S_ISREG(st.st_mode) or stat.S_ISSOCK(st.st_mode):
            out.append(fd)
    return out


def main() -> int:
    piddir, mode = sys.argv[1], sys.argv[2]
    secs = float(sys.argv[3]) if len(sys.argv) > 3 else 1.0
    open(os.path.join(piddir, f"pid-{os.getpid()}"), "w").close()
    if mode == "sleep":
        time.sleep(secs)
        return 0
    if mode == "fail":
        return 3
    if mode == "grandchild":
        if os.fork() == 0:
            os.setsid()
            if os.fork() == 0:
                open(os.path.join(piddir, f"pid-{os.getpid()}"), "w").close()
                time.sleep(secs * 2)
                os._exit(0)
            os._exit(0)
        time.sleep(secs)
        return 0
    if mode == "ignore-term":
        signal.signal(signal.SIGTERM, signal.SIG_IGN)
        time.sleep(secs)
        return 0
    if mode == "close-fds":
        for fd in inherited():
            try:
                os.close(fd)
            except OSError:
                pass
        time.sleep(secs)
        return 0
    if mode == "report-fds":
        seen = " ".join(str(fd) for fd in inherited())  # before opening the report file itself
        with open(os.path.join(piddir, f"fds-{os.getpid()}"), "w") as f:
            f.write(seen)
        time.sleep(secs)
        return 0
    if mode == "try-unlock":
        r, _ = os.pipe()
        res = []
        for fd in inherited():
            if not stat.S_ISREG(os.fstat(fd).st_mode):
                continue
            for name, fn in (("unlock", lambda: fcntl.flock(fd, fcntl.LOCK_UN)), ("close", lambda: os.close(fd)),
                             ("dup2", lambda: os.dup2(r, fd))):
                try:
                    fn()
                    res.append(f"{name}:allowed")
                except OSError as e:
                    res.append(f"{name}:errno{e.errno}")
        with open(os.path.join(piddir, f"unlock-{os.getpid()}"), "w") as f:
            f.write(" ".join(res))
        time.sleep(secs)
        return 0
    return 9


if __name__ == "__main__":
    sys.exit(main())
