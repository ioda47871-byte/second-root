#!/usr/bin/python3 -I
"""Codex reviewer prototype (Issue: Crosswalk task #ht9cb3, R-01): keep inherited lock descriptors alive.

seal_exec.py --fd N [--fd M ...] [--keep K ...] -- <command> [args...]

The guardian takes the worker locks (autostart.lock, cycle.lock) and its own run.lock with flock on read-only
descriptors and hands the SAME open file descriptions to every payload process (gateway, Codex). flock belongs to
the open file description, so the kernel keeps the lock until the LAST process holding a reference exits.

This wrapper makes that hold impossible to give up from inside the payload. Before it execs the command it:
  1. checks every --fd is open, refers to a regular file and is locked by someone (a test probe, not a proof);
  2. clears FD_CLOEXEC on it, so exec and fork keep it;
  3. sets no_new_privs and installs a seccomp filter that answers EPERM to every call that could drop or hand
     over the hold on those descriptors: flock(fd), close(fd), close_range covering fd, dup2/dup3 onto fd,
     fcntl(fd, F_SETFD), ioctl(fd, FIOCLEX), and pidfd_getfd (another process stealing it). 32-bit and x32
     syscall entry points end the process (they would bypass the argument checks).
The filter is inherited by every child and cannot be removed. A payload process that never closes the
descriptor keeps the lock until it exits; one that tries to close it gets EPERM and still holds it.

Limits (documented in docs/operations/codex-reviewer.md, R-01): sendmsg(SCM_RIGHTS) can still pass a copy to a
process outside the payload; that copy could unlock it. The guardian's second hold (the systemd fd store) and the
mount/network allowlist are what stop that; this filter alone is not the whole answer.

Also usable as a library: build_filter(fds) returns the raw sock_filter bytes (the form bwrap --seccomp reads).
"""
from __future__ import annotations

import ctypes
import fcntl
import os
import stat
import struct
import sys

# x86_64 syscall numbers (arch/x86/entry/syscalls/syscall_64.tbl)
NR = {
    "ioctl": 16,
    "dup2": 33,
    "fcntl": 72,
    "flock": 73,
    "close": 3,
    "dup3": 292,
    "close_range": 436,
    "pidfd_getfd": 438,
}
AUDIT_ARCH_X86_64 = 0xC000003E
X32_SYSCALL_BIT = 0x40000000
F_SETFD = 2
FIOCLEX = 0x5451
EPERM = 1

SECCOMP_RET_KILL_PROCESS = 0x80000000
SECCOMP_RET_ERRNO = 0x00050000
SECCOMP_RET_ALLOW = 0x7FFF0000

# classic BPF opcodes
LD_W_ABS = 0x20
JEQ_K = 0x15
JGE_K = 0x35
JGT_K = 0x25
JSET_K = 0x45
RET_K = 0x06

OFF_NR = 0
OFF_ARCH = 4


def _arg_lo(i: int) -> int:
    # struct seccomp_data: nr(4) arch(4) instruction_pointer(8) args[6](8 each); little endian low word first.
    return 16 + 8 * i


class _Asm:
    """A tiny assembler: jumps name labels; offsets are resolved at the end."""

    def __init__(self) -> None:
        self.ins: list[tuple[int, object, object, int]] = []
        self.labels: dict[str, int] = {}

    def label(self, name: str) -> None:
        if name in self.labels:
            raise ValueError(f"duplicate label {name}")
        self.labels[name] = len(self.ins)

    def ld(self, off: int) -> None:
        self.ins.append((LD_W_ABS, 0, 0, off))

    def jmp(self, code: int, k: int, jt: object, jf: object) -> None:
        self.ins.append((code, jt, jf, k))

    def ret(self, k: int) -> None:
        self.ins.append((RET_K, 0, 0, k))

    def assemble(self) -> bytes:
        out = bytearray()
        for i, (code, jt, jf, k) in enumerate(self.ins):
            def rel(t: object) -> int:
                if isinstance(t, int):
                    return t
                target = self.labels[t]  # type: ignore[index]
                off = target - (i + 1)
                if not 0 <= off <= 255:
                    raise ValueError("jump out of range")
                return off
            out += struct.pack("<HBBI", code, rel(jt), rel(jf), k & 0xFFFFFFFF)
        return bytes(out)


def build_filter(fds: list[int]) -> bytes:
    fds = sorted(set(fds))
    if not fds or any(f < 0 or f > 0xFFFF for f in fds):
        raise ValueError("bad descriptor list")
    a = _Asm()
    deny = "deny"
    allow = "allow"
    kill = "kill"
    a.ld(OFF_ARCH)
    a.jmp(JEQ_K, AUDIT_ARCH_X86_64, 0, kill)
    a.ld(OFF_NR)
    a.jmp(JSET_K, X32_SYSCALL_BIT, kill, 0)

    def fd_in_set(arg: int, blk: str) -> None:
        # A = low word of args[arg]; any match -> deny; else allow.
        a.ld(_arg_lo(arg))
        for f in fds:
            a.jmp(JEQ_K, f, deny, 0)
        a.ret(SECCOMP_RET_ALLOW)

    # dispatch on syscall number
    for name in ("close", "flock", "dup2", "dup3", "fcntl", "ioctl", "close_range", "pidfd_getfd"):
        a.jmp(JEQ_K, NR[name], f"b_{name}", 0)
    a.ret(SECCOMP_RET_ALLOW)

    a.label("b_close")
    fd_in_set(0, "close")
    a.label("b_flock")
    fd_in_set(0, "flock")
    a.label("b_dup2")
    fd_in_set(1, "dup2")
    a.label("b_dup3")
    fd_in_set(1, "dup3")

    a.label("b_fcntl")
    a.ld(_arg_lo(1))
    a.jmp(JEQ_K, F_SETFD, "fcntl_fd", allow)
    a.label("fcntl_fd")
    fd_in_set(0, "fcntl")

    a.label("b_ioctl")
    a.ld(_arg_lo(1))
    a.jmp(JEQ_K, FIOCLEX, "ioctl_fd", allow)
    a.label("ioctl_fd")
    fd_in_set(0, "ioctl")

    # close_range(first, last, flags): deny when first <= f <= last for any sealed f (unsigned compare).
    a.label("b_close_range")
    for i, f in enumerate(fds):
        nxt = f"cr_next_{i}"
        a.ld(_arg_lo(0))
        a.jmp(JGT_K, f, nxt, 0)  # first > f: f not covered
        a.ld(_arg_lo(1))
        a.jmp(JGE_K, f, deny, nxt)  # last >= f: covered
        a.label(nxt)
    a.ret(SECCOMP_RET_ALLOW)

    a.label("b_pidfd_getfd")
    a.ret(SECCOMP_RET_ERRNO | EPERM)

    a.label(deny)
    a.ret(SECCOMP_RET_ERRNO | EPERM)
    a.label(allow)
    a.ret(SECCOMP_RET_ALLOW)
    a.label(kill)
    a.ret(SECCOMP_RET_KILL_PROCESS)
    return a.assemble()


class _SockFprog(ctypes.Structure):
    _fields_ = [("len", ctypes.c_ushort), ("filter", ctypes.c_void_p)]


PR_SET_NO_NEW_PRIVS = 38
PR_SET_SECCOMP = 22
SECCOMP_MODE_FILTER = 2


def install(fds: list[int]) -> None:
    prog = build_filter(fds)
    libc = ctypes.CDLL(None, use_errno=True)
    if libc.prctl(PR_SET_NO_NEW_PRIVS, 1, 0, 0, 0) != 0:
        raise OSError(ctypes.get_errno(), "PR_SET_NO_NEW_PRIVS failed")
    buf = ctypes.create_string_buffer(prog, len(prog))
    fprog = _SockFprog(len(prog) // 8, ctypes.cast(buf, ctypes.c_void_p))
    if libc.prctl(PR_SET_SECCOMP, SECCOMP_MODE_FILTER, ctypes.byref(fprog), 0, 0) != 0:
        raise OSError(ctypes.get_errno(), "PR_SET_SECCOMP failed")


def _fail(code: str) -> "NoReturn":  # type: ignore[name-defined]
    sys.stderr.write(f"SEAL_STOP {code}\n")
    sys.exit(20)


def _is_locked_elsewhere(fd: int) -> bool:
    """True when the file under fd is flock-ed (a fresh descriptor cannot take a shared lock right now)."""
    try:
        probe = os.open(f"/proc/self/fd/{fd}", os.O_RDONLY | os.O_CLOEXEC)
    except OSError:
        return False
    try:
        fcntl.flock(probe, fcntl.LOCK_SH | fcntl.LOCK_NB)
    except BlockingIOError:
        return True
    except OSError:
        return False
    else:
        fcntl.flock(probe, fcntl.LOCK_UN)
        return False
    finally:
        os.close(probe)


def main(argv: list[str]) -> None:
    fds: list[int] = []
    keep: list[int] = []
    i = 0
    while i < len(argv) and argv[i] != "--":
        if argv[i] in ("--fd", "--keep") and i + 1 < len(argv) and argv[i + 1].isdigit():
            (fds if argv[i] == "--fd" else keep).append(int(argv[i + 1]))
            i += 2
            continue
        _fail("USAGE")
    if i >= len(argv) - 1 or not fds:
        _fail("USAGE")
    cmd = argv[i + 1:]
    # --keep: a non-lock descriptor (the gateway socket) that must also survive into the payload's children
    for fd in keep:
        try:
            os.fstat(fd)
        except OSError:
            _fail(f"FD_NOT_OPEN {fd}")
        os.set_inheritable(fd, True)
    for fd in fds:
        try:
            st = os.fstat(fd)
        except OSError:
            _fail(f"FD_NOT_OPEN {fd}")
        if not stat.S_ISREG(st.st_mode):
            _fail(f"FD_NOT_REGULAR {fd}")
        if not _is_locked_elsewhere(fd):
            _fail(f"FD_NOT_LOCKED {fd}")
        os.set_inheritable(fd, True)
    try:
        install(fds + keep)
    except OSError as e:
        _fail(f"SECCOMP {e.errno}")
    try:
        os.execv(cmd[0], cmd)
    except OSError as e:
        _fail(f"EXEC {e.errno}")


if __name__ == "__main__":
    main(sys.argv[1:])
