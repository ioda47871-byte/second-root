#!/usr/bin/python3 -I
"""Test stand-in for the service manager's fd store (L1) — T0 only, never installed.

    holder.py <socket-path> <status-file> -- <guardian argv...>

Like systemd for a unit with FileDescriptorStoreMax: it is a child subreaper, starts the guardian as its child,
accepts the guardian's FDSTORE=1 message with the lock descriptors (SCM_RIGHTS) and answers "OK <n>", and keeps
those descriptors until EVERY process it started (the guardian and all orphans re-parented to it) has exited —
the unit-is-dead moment. Only then it closes them and writes "released <monotonic_ns>" to the status file.
HOLDER_NO_ACK=1 makes it take the descriptors without answering (the guardian must then refuse to start payloads).
"""
import array
import ctypes
import os
import socket
import sys
import threading
import time

PR_SET_CHILD_SUBREAPER = 36


def main() -> int:
    sock_path, status = sys.argv[1], sys.argv[2]
    assert sys.argv[3] == "--"
    argv = sys.argv[4:]
    libc = ctypes.CDLL(None, use_errno=True)
    assert libc.prctl(PR_SET_CHILD_SUBREAPER, 1, 0, 0, 0) == 0
    held: list[int] = []
    srv = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM | socket.SOCK_CLOEXEC)
    srv.bind(sock_path)
    srv.listen(4)

    def accept_loop() -> None:
        while True:
            try:
                conn, _ = srv.accept()
            except OSError:
                return
            fds = array.array("i")
            msg, anc, _, _ = conn.recvmsg(64, socket.CMSG_SPACE(16 * fds.itemsize))
            for level, typ, data in anc:
                if level == socket.SOL_SOCKET and typ == socket.SCM_RIGHTS:
                    fds.frombytes(data[: len(data) - (len(data) % fds.itemsize)])
            for fd in fds:
                os.set_inheritable(fd, False)
                held.append(fd)
            if msg.startswith(b"FDSTORE=1") and os.environ.get("HOLDER_NO_ACK") != "1":
                conn.sendall(b"OK %d" % len(fds))
            conn.close()

    guardian = os.fork()
    if guardian == 0:
        os.execv(argv[0], argv)
    # the socket already listens, so a connect made before this thread runs simply waits in the backlog
    threading.Thread(target=accept_loop, daemon=True).start()
    guardian_rc = None
    while True:
        try:
            pid, st = os.wait()
        except ChildProcessError:
            break
        if pid == guardian:
            guardian_rc = os.waitstatus_to_exitcode(st)
    # every descendant is gone: the "unit" is dead, the store is flushed
    released = time.monotonic_ns()
    for fd in held:
        os.close(fd)
    srv.close()
    with open(status, "w") as f:
        f.write(f"released {released} guardian {guardian_rc} held {len(held)}\n")
    return 0 if guardian_rc is None else (guardian_rc if guardian_rc >= 0 else 128 - guardian_rc)


if __name__ == "__main__":
    sys.exit(main())
