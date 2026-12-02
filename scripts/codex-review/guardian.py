#!/usr/bin/python3 -I
"""Codex reviewer prototype (Crosswalk task #ht9cb3): the root guardian of one review run.

    guardian.py <run-spec.json>

PROTOTYPE. Nothing calls this yet: no unit, timer or existing script runs it, and it is not installed anywhere.
The run spec is written by launch.sh into a root-only run directory; this file trusts only that spec.

What it guarantees (R-01, docs/operations/codex-reviewer.md):
  The worker locks (/var/lib/sr-imagefirst-autostart/autostart.lock, /var/lib/sr-design-cycle/cycle.lock) and the
  reviewer's own run.lock are held for at least as long as ANY payload process (gateway, Codex and everything
  they start) is alive. The existing worker scripts are not changed: they keep using `flock -n` on those paths
  and simply see "busy" while a review runs.

  Two independent holds of the same open file descriptions, so that losing either one keeps the invariant:
    L1  the service manager: the descriptors are pushed into the unit's systemd fd store (FDSTORE=1) before any
        payload starts. systemd keeps them until the unit is dead, which is after every process of the unit's
        cgroup has exited. Killing the guardian (SIGKILL, OOM) does not release them.
    L2  the payload itself: every payload process inherits the same read-only descriptors through
        seal_exec.py, whose seccomp filter makes flock(LOCK_UN)/close/dup-over/close-on-exec on them fail.
        The kernel drops the lock only when the last holder exits.
  The guardian also keeps its own copies until the payload is gone (a third, weaker hold).

Order (fail closed at every step; nothing after a failed step runs):
  1. spec and paths checked; no leftover marker from an unrecovered run
  2. locks: run.lock, autostart.lock, cycle.lock (only if its directory exists, as the pilot does), each opened
     O_RDONLY|O_NOFOLLOW|O_CLOEXEC and taken with LOCK_EX|LOCK_NB; inode re-checked against the path. Any
     failure releases everything taken so far.
  3. the worker units are checked again while the locks are held
  4. marker written; L1 hand-off verified (NFileDescriptorStore); only then payloads start
  5. payloads: own session, payload cgroup (systemd mode), lock fds inherited, sealed by seal_exec.py
  6. wait until no descendant is left (child subreaper + cgroup.events populated=0); SIGTERM, timeout or a
     payload failure drains: SIGTERM, grace, then cgroup.kill / SIGKILL to every descendant, wait again
  7. marker removed; exit. The fd store is flushed by systemd when the unit is dead.
"""
from __future__ import annotations

import ctypes
import errno
import fcntl
import json
import os
import signal
import socket
import stat
import subprocess
import sys
import time

EXIT_OK = 0
EXIT_BUSY = 10
EXIT_STOP = 20
EXIT_NOT_RECOVERED = 21
EXIT_PAYLOAD_FAILED = 30
EXIT_DRAINED = 31

PR_SET_CHILD_SUBREAPER = 36


def say(code: str, detail: str = "") -> None:
    # Codes and counts only: never a secret, a path under a home, or payload output.
    sys.stderr.write(f"GUARDIAN {code}{(' ' + detail) if detail else ''}\n")
    sys.stderr.flush()


class Stop(Exception):
    def __init__(self, exit_code: int, code: str, detail: str = "") -> None:
        super().__init__(code)
        self.exit_code = exit_code
        self.code = code
        self.detail = detail


# ---------------------------------------------------------------- spec


def load_spec(path: str) -> dict:
    try:
        st = os.stat(path, follow_symlinks=False)
    except OSError:
        raise Stop(EXIT_STOP, "SPEC_MISSING")
    if not stat.S_ISREG(st.st_mode) or st.st_mode & 0o022:
        raise Stop(EXIT_STOP, "SPEC_UNSAFE")
    with open(path, "rb") as f:
        raw = f.read(65536 + 1)
    if len(raw) > 65536:
        raise Stop(EXIT_STOP, "SPEC_TOO_LARGE")
    try:
        spec = json.loads(raw)
    except ValueError:
        raise Stop(EXIT_STOP, "SPEC_INVALID")
    need = {"run_id", "mode", "owner_uid", "locks", "marker", "payloads", "seal", "python",
            "run_timeout_sec", "drain_sec"}
    if not isinstance(spec, dict) or not need <= set(spec) or spec["mode"] not in ("systemd", "test"):
        raise Stop(EXIT_STOP, "SPEC_INVALID")
    if not isinstance(spec["payloads"], list) or not spec["payloads"]:
        raise Stop(EXIT_STOP, "SPEC_INVALID")
    return spec


def trusted_dir(path: str, owner: int) -> None:
    """Every directory from path up to / is a real directory, owned by owner or root, not group/other writable."""
    p = os.path.abspath(path)
    while True:
        try:
            st = os.stat(p, follow_symlinks=False)
        except OSError:
            raise Stop(EXIT_STOP, "PATH_MISSING")
        if not stat.S_ISDIR(st.st_mode):
            raise Stop(EXIT_STOP, "PATH_NOT_DIR")
        if st.st_uid not in (owner, 0):
            raise Stop(EXIT_STOP, "PATH_OWNER")
        # /tmp-like sticky roots are allowed only above the owner's own directories (tests run under $TMPDIR)
        if st.st_mode & 0o022 and not (st.st_mode & stat.S_ISVTX):
            raise Stop(EXIT_STOP, "PATH_WRITABLE")
        if p == "/":
            return
        p = os.path.dirname(p)


# ---------------------------------------------------------------- locks


def take_locks(spec: dict) -> list[int]:
    """All or nothing. Returns the descriptors in acquisition order."""
    owner = int(spec["owner_uid"])
    taken: list[int] = []
    try:
        for entry in spec["locks"]:
            path = entry["path"]
            parent = os.path.dirname(path)
            if entry.get("if_dir_exists"):
                try:
                    pst = os.stat(parent, follow_symlinks=False)
                except FileNotFoundError:
                    continue
                if stat.S_ISLNK(pst.st_mode):
                    raise Stop(EXIT_STOP, "LOCK_DIR_LINK")
            trusted_dir(parent, owner)
            try:
                fd = os.open(path, os.O_RDONLY | os.O_CREAT | os.O_NOFOLLOW | os.O_CLOEXEC, 0o644)
            except OSError as e:
                raise Stop(EXIT_STOP, "LOCK_OPEN", str(e.errno))
            taken.append(fd)
            st = os.fstat(fd)
            if not stat.S_ISREG(st.st_mode) or st.st_uid not in (owner, 0) or st.st_mode & 0o022:
                raise Stop(EXIT_STOP, "LOCK_FILE_UNSAFE")
            try:
                fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
            except BlockingIOError:
                raise Stop(EXIT_BUSY, "LOCK_BUSY", os.path.basename(path))
            # the path must still name the inode we locked (a worker opens the path, not our descriptor)
            try:
                pst = os.stat(path, follow_symlinks=False)
            except OSError:
                raise Stop(EXIT_STOP, "LOCK_INODE")
            if (pst.st_dev, pst.st_ino) != (st.st_dev, st.st_ino):
                raise Stop(EXIT_STOP, "LOCK_INODE")
        return taken
    except Stop:
        for fd in taken:
            os.close(fd)
        raise


# ---------------------------------------------------------------- L1: fd store


def _send_fds(sock_addr: str, kind: int, fds: list[int], payload: bytes) -> socket.socket:
    s = socket.socket(socket.AF_UNIX, kind | socket.SOCK_CLOEXEC)
    addr = "\0" + sock_addr[1:] if sock_addr.startswith("@") else sock_addr
    s.connect(addr)
    s.sendmsg([payload], [(socket.SOL_SOCKET, socket.SCM_RIGHTS, bytes(memoryview(_fd_array(fds))))])
    return s


def _fd_array(fds: list[int]) -> bytearray:
    import array
    return bytearray(array.array("i", fds).tobytes())


def hand_to_fdstore(spec: dict, fds: list[int]) -> None:
    if spec["mode"] == "systemd":
        addr = os.environ.get("NOTIFY_SOCKET", "")
        unit = os.environ.get("SR_REVIEW_UNIT", "")
        if not addr or not unit.startswith("sr-codex-review-"):
            raise Stop(EXIT_STOP, "FDSTORE_NO_SOCKET")
        try:
            _send_fds(addr, socket.SOCK_DGRAM, fds, b"FDSTORE=1\nFDNAME=srreviewlocks").close()
        except OSError as e:
            raise Stop(EXIT_STOP, "FDSTORE_SEND", str(e.errno))
        # verify: the manager must report all of them before a payload may start
        deadline = time.monotonic() + 10
        while time.monotonic() < deadline:
            r = subprocess.run(["/usr/bin/systemctl", "show", "--value", "-p", "NFileDescriptorStore", unit],
                               capture_output=True, text=True, timeout=10)
            if r.returncode == 0 and r.stdout.strip().isdigit() and int(r.stdout.strip()) >= len(fds):
                return
            time.sleep(0.2)
        raise Stop(EXIT_STOP, "FDSTORE_NOT_CONFIRMED")
    holder = spec.get("test_fdstore")
    if holder is None:
        return  # tests of L2 alone run without a holder
    try:
        s = _send_fds(holder, socket.SOCK_STREAM, fds, b"FDSTORE=1")
        s.settimeout(10)
        ack = s.recv(16)
        s.close()
    except OSError as e:
        raise Stop(EXIT_STOP, "FDSTORE_SEND", str(e.errno))
    if ack != b"OK %d" % len(fds):
        raise Stop(EXIT_STOP, "FDSTORE_NOT_CONFIRMED")


# ---------------------------------------------------------------- marker


def write_marker(spec: dict) -> None:
    marker = spec["marker"]
    trusted_dir(os.path.dirname(marker), int(spec["owner_uid"]))
    try:
        fd = os.open(marker, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW | os.O_CLOEXEC, 0o600)
    except FileExistsError:
        raise Stop(EXIT_NOT_RECOVERED, "PREVIOUS_RUN_NOT_RECOVERED")
    with os.fdopen(fd, "w") as f:
        f.write(json.dumps({"run_id": spec["run_id"], "pid": os.getpid(), "started": int(time.time())}) + "\n")
        f.flush()
        os.fsync(f.fileno())


def remove_marker(spec: dict) -> None:
    try:
        os.unlink(spec["marker"])
    except FileNotFoundError:
        pass


# ---------------------------------------------------------------- payload


class Payloads:
    def __init__(self, spec: dict, lock_fds: list[int]) -> None:
        self.spec = spec
        self.lock_fds = lock_fds
        self.procs: dict[str, subprocess.Popen] = {}
        self.cgroup = None
        if spec["mode"] == "systemd":
            self.cgroup = self._make_cgroup()

    def _make_cgroup(self) -> str:
        with open("/proc/self/cgroup") as f:
            line = f.read().strip()
        rel = line.split("::", 1)[1] if line.startswith("0::") else ""
        if not rel.endswith("/" + os.environ.get("SR_REVIEW_UNIT", "?")):
            raise Stop(EXIT_STOP, "CGROUP_NOT_OWN_UNIT")
        path = "/sys/fs/cgroup" + rel + "/payload"
        try:
            os.mkdir(path, 0o755)
        except OSError as e:
            raise Stop(EXIT_STOP, "CGROUP_MKDIR", str(e.errno))
        return path

    def start(self, extra_fds: dict[str, list[int]], subst: dict[str, object]) -> None:
        seal_fds = []
        for fd in self.lock_fds:
            seal_fds += ["--fd", str(fd)]
        for p in self.spec["payloads"]:
            name = p["name"]
            # only the wiring placeholders are substituted; argv is otherwise taken from the root-only spec as is
            argv = [str(subst[a[1:-1]]) if isinstance(a, str) and a.startswith("{") and a.endswith("}")
                    and a[1:-1] in subst and not a[1:-1].startswith("_") else a for a in p["argv"]]
            if p.get("seal", True):
                keep = []
                for fd in extra_fds.get(name, []):
                    if fd in subst.get("_keep", ()):  # type: ignore[operator]
                        keep += ["--keep", str(fd)]
                argv = [self.spec["python"], "-I", self.spec["seal"], *seal_fds, *keep, "--", *argv]
            if self.spec["mode"] == "systemd":
                argv = ["/usr/bin/setpriv", f"--reuid={int(p['uid'])}", f"--regid={int(p['gid'])}", "--clear-groups",
                        "--no-new-privs", "--inh-caps=-all", "--bounding-set=-all", "--", *argv]
            cg = self.cgroup

            def pre(cg: str | None = cg) -> None:
                if cg is not None:
                    with open(cg + "/cgroup.procs", "w") as f:
                        f.write("0")
                # the guardian is not killable by the payload's signals; the payload gets its own session
            env = {k: str(v) for k, v in p.get("env", {}).items()}
            env.setdefault("PATH", "/usr/bin:/bin")
            pass_fds = tuple(self.lock_fds) + tuple(extra_fds.get(name, []))
            try:
                proc = subprocess.Popen(argv, env=env, pass_fds=pass_fds, close_fds=True, start_new_session=True,
                                        stdin=subprocess.DEVNULL, preexec_fn=pre)
            except OSError as e:
                raise Stop(EXIT_STOP, "PAYLOAD_START", f"{name} {e.errno}")
            self.procs[name] = proc
            say("PAYLOAD_STARTED", name)

    def is_primary(self, proc: subprocess.Popen) -> bool:
        for p in self.spec["payloads"]:
            if self.procs.get(p["name"]) is proc:
                return bool(p.get("primary"))
        return False

    # -- descendants: the guardian is a child subreaper, so every orphan comes back to it

    def descendants(self) -> list[int]:
        me = os.getpid()
        out = []
        for d in os.listdir("/proc"):
            if not d.isdigit():
                continue
            try:
                with open(f"/proc/{d}/stat") as f:
                    s = f.read()
            except OSError:
                continue
            ppid = int(s.rsplit(")", 1)[1].split()[1])
            if ppid == me:
                out.append(int(d))
        return out

    def reap(self) -> None:
        """Collect every exited child (payloads and re-parented orphans); statuses are kept for the named ones."""
        while True:
            try:
                pid, status = os.waitpid(-1, os.WNOHANG)
            except ChildProcessError:
                return
            if pid == 0:
                return
            for proc in self.procs.values():
                if proc.pid == pid and proc.returncode is None:
                    proc.returncode = os.waitstatus_to_exitcode(status)

    def cgroup_populated(self) -> bool:
        if self.cgroup is None:
            return False
        with open(self.cgroup + "/cgroup.events") as f:
            for line in f:
                k, _, v = line.partition(" ")
                if k == "populated":
                    return v.strip() == "1"
        return True  # unknown: treat as still populated

    def empty(self) -> bool:
        self.reap()
        try:
            os.waitpid(-1, os.WNOHANG)
            has_children = True
        except ChildProcessError:
            has_children = False
        return not has_children and not self.cgroup_populated()

    def signal_all(self, sig: int) -> None:
        if sig == signal.SIGKILL and self.cgroup is not None:
            try:
                with open(self.cgroup + "/cgroup.kill", "w") as f:
                    f.write("1")
            except OSError:
                pass
        for proc in self.procs.values():
            try:
                os.killpg(proc.pid, sig)
            except (ProcessLookupError, PermissionError):
                pass
        for pid in self.descendants():
            try:
                os.kill(pid, sig)
            except (ProcessLookupError, PermissionError):
                pass


# ---------------------------------------------------------------- gateway wiring (R-03)


def _read_credential(spec: dict, name: str) -> bytes:
    """A credential file the service manager placed (LoadCredential) or, in tests, a fixture directory."""
    base = os.environ.get("CREDENTIALS_DIRECTORY") if spec["mode"] == "systemd" else spec.get("test_credentials_dir")
    if not base or "/" in name or name.startswith("."):
        raise Stop(EXIT_STOP, "CREDENTIAL_DIR")
    try:
        fd = os.open(os.path.join(base, name), os.O_RDONLY | os.O_NOFOLLOW | os.O_CLOEXEC)
    except OSError:
        raise Stop(EXIT_STOP, "CREDENTIAL_MISSING", name)
    try:
        st = os.fstat(fd)
        if not stat.S_ISREG(st.st_mode) or st.st_mode & 0o077 or st.st_size > 4096:
            raise Stop(EXIT_STOP, "CREDENTIAL_UNSAFE", name)
        return os.read(fd, 4097)
    finally:
        os.close(fd)


def wire_gateway(spec: dict) -> tuple[dict[str, list[int]], dict[str, object], list[int]]:
    """socketpair gateway<->Codex and one pipe per key. Keys go through pipes: never argv, env or a file the
    payload can open. Returns (fds per payload, argv placeholders, every fd to close in the guardian)."""
    w = spec.get("wiring")
    if not w:
        return {}, {}, []
    gw_end, cx_end = socket.socketpair(socket.AF_UNIX, socket.SOCK_STREAM)
    gw_fd, cx_fd = gw_end.detach(), cx_end.detach()
    out = [gw_fd, cx_fd]
    fixed = w.get("codex_fd_number")
    if fixed is not None:
        # Codex's config.toml names the relay's descriptor as a fixed number (it cannot be a placeholder there)
        if not isinstance(fixed, int) or not 10 <= fixed <= 255:
            raise Stop(EXIT_STOP, "SPEC_INVALID")
        os.dup2(cx_fd, fixed, inheritable=False)
        out.append(fixed)
        cx_fd = fixed
    key_fds = {}
    for label in ("ro", "out"):
        secret = _read_credential(spec, w["credentials"][label])
        r, wr = os.pipe2(os.O_CLOEXEC)
        out += [r, wr]
        os.write(wr, secret)
        secret = b""
        os.close(wr)
        out.remove(wr)
        key_fds[label] = r
    gw, cx = w["gateway"], w["codex"]
    extra = {gw: [gw_fd, key_fds["ro"], key_fds["out"]], cx: [cx_fd]}
    subst: dict[str, object] = {"conn_fd": gw_fd, "key_ro_fd": key_fds["ro"], "key_out_fd": key_fds["out"],
                                "codex_fd": cx_fd, "_keep": (cx_fd, gw_fd)}
    return extra, subst, out


# ---------------------------------------------------------------- main


_term = False


def _on_term(signum: int, frame: object) -> None:
    global _term
    _term = True


def recheck_workers(spec: dict) -> None:
    cmd = spec.get("recheck_cmd")
    if spec["mode"] == "systemd":
        for unit in ("sr-design-cycle.service", "sr-imagefirst-autorun.service"):
            r = subprocess.run(["/usr/bin/systemctl", "show", "-p", "ActiveState", "--value", unit],
                               capture_output=True, text=True, timeout=10)
            if r.returncode != 0 or r.stdout.strip() not in ("inactive", "failed"):
                raise Stop(EXIT_BUSY, "WORKER_ACTIVE", unit)
        return
    if cmd:
        r = subprocess.run(cmd, capture_output=True, timeout=10)
        if r.returncode != 0:
            raise Stop(EXIT_BUSY, "WORKER_ACTIVE")


def run(spec: dict) -> int:
    libc = ctypes.CDLL(None, use_errno=True)
    if libc.prctl(PR_SET_CHILD_SUBREAPER, 1, 0, 0, 0) != 0:
        raise Stop(EXIT_STOP, "SUBREAPER")
    signal.signal(signal.SIGTERM, _on_term)
    signal.signal(signal.SIGINT, _on_term)
    signal.signal(signal.SIGHUP, _on_term)

    if os.path.lexists(spec["marker"]):
        raise Stop(EXIT_NOT_RECOVERED, "PREVIOUS_RUN_NOT_RECOVERED")
    lock_fds = take_locks(spec)
    say("LOCKED", str(len(lock_fds)))
    recheck_workers(spec)
    write_marker(spec)
    payloads = None
    try:
        hand_to_fdstore(spec, lock_fds)
        say("FDSTORE_CONFIRMED" if (spec["mode"] == "systemd" or spec.get("test_fdstore")) else "FDSTORE_NONE")
        if _term:
            raise Stop(EXIT_DRAINED, "TERM_BEFORE_START")
        extra, subst, wiring_fds = wire_gateway(spec)
        payloads = Payloads(spec, lock_fds)
        try:
            payloads.start(extra, subst)
        finally:
            for fd in wiring_fds:  # the guardian keeps no end of the wiring
                try:
                    os.close(fd)
                except OSError:
                    pass
        deadline = time.monotonic() + float(spec["run_timeout_sec"])
        failed = False
        result = EXIT_OK
        reported: set[str] = set()
        while True:
            payloads.reap()
            for name, proc in payloads.procs.items():
                if proc.returncode is not None and name not in reported:
                    reported.add(name)
                    if proc.returncode != 0:
                        failed = True
                        say("PAYLOAD_FAILED", f"{name} {proc.returncode}")
                    else:
                        say("PAYLOAD_EXITED", name)
            if payloads.empty():
                break
            primaries = [p for p in payloads.procs.values() if payloads.is_primary(p)]
            if primaries and all(p.returncode is not None for p in primaries) and not failed:
                # the work is done (Codex exited 0): the helpers (gateway) are stopped the same careful way
                say("PRIMARY_DONE")
                drain(spec, payloads)
                break
            if _term or failed or time.monotonic() > deadline:
                result = EXIT_PAYLOAD_FAILED if failed else EXIT_DRAINED
                say("DRAINING", "term" if _term else ("failed" if failed else "timeout"))
                drain(spec, payloads)
                break
            time.sleep(0.05)
        judged = [p for p in payloads.procs.values() if payloads.is_primary(p)] or list(payloads.procs.values())
        if result == EXIT_OK and any(p.returncode != 0 for p in judged):
            result = EXIT_PAYLOAD_FAILED
        # nothing of the payload is left: only now may the marker go (the fd store goes when the unit is dead)
        if not payloads.empty():
            raise Stop(EXIT_STOP, "PAYLOAD_NOT_EMPTY")
        remove_marker(spec)
        say("RELEASED")
        return result
    except Stop:
        if payloads is not None:
            drain(spec, payloads)
            if payloads.empty():
                remove_marker(spec)
        else:
            remove_marker(spec)
        raise
    finally:
        for fd in lock_fds:
            try:
                os.close(fd)
            except OSError:
                pass


def drain(spec: dict, payloads: Payloads) -> None:
    payloads.signal_all(signal.SIGTERM)
    grace = time.monotonic() + float(spec["drain_sec"])
    while time.monotonic() < grace:
        if payloads.empty():
            return
        time.sleep(0.05)
    say("KILLING")
    while not payloads.empty():
        payloads.signal_all(signal.SIGKILL)
        time.sleep(0.05)


def main(argv: list[str]) -> int:
    if len(argv) != 1:
        say("USAGE")
        return EXIT_STOP
    try:
        spec = load_spec(argv[0])
        return run(spec)
    except Stop as s:
        say(s.code, s.detail)
        return s.exit_code


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
