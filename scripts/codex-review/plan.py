#!/usr/bin/python3 -I
"""Codex reviewer prototype (Crosswalk task #ht9cb3): compose one review run — and only compose it.

    plan.py --release <dir> --run-id <id> --task <id> [--test-root <dir> --test-uids <codex>:<gw>]

Prints one JSON object: the systemd-run argv for the guardian's unit, the guardian's run spec and the gateway's
config. It starts nothing and writes nothing. launch.sh would write the spec and config into the root-only run
directory and run the argv; in this prototype launch.sh refuses to run (PROTOTYPE_NO_RUN).

The shape (docs/operations/codex-reviewer.md):
  unit   root guardian, Delegate=yes, FileDescriptorStoreMax (L1), the jail's hardening and network namespace,
         LoadCredential for the two keys (root-only files; the payloads never get them as files)
  codex  setpriv -> sr-codexreview, seal_exec (L2), bwrap with an allowlist of mounts (no `--ro-bind / /`),
         CODEX_HOME = the reviewer's state dir with config.toml / AGENTS.md bound read-only over it,
         requirements.toml at /etc/codex inside the sandbox only, relay on fd 63
  gateway setpriv -> sr-codexreview-gw, seal_exec, bwrap allowlist, its config bound read-only, keys on pipes
"""
from __future__ import annotations

import argparse
import json
import os
import pwd
import re
import sys

LIB = "/usr/local/lib/sr-codex-review"
STATE = "/var/lib/sr-codex-review"
INNER_RELEASE = f"{LIB}/release"
INNER_HOME = f"{STATE}/home"
RUN_RE = re.compile(r"^[0-9]{8}T[0-9]{6}Z-[a-f0-9]{8}$")
TASK_RE = re.compile(r"^[a-z0-9]{4,16}$")
READ_ROOM = "secondrootdev"
OUT_ROOM = "secondrootdev-review"
ALLOWED_FILES = ["spec.md", "baseline.md"]

HARDENING = [
    "Type=exec", "Delegate=yes", "FileDescriptorStoreMax=8", "NotifyAccess=main",
    "KillMode=mixed", "TimeoutStopSec=60", "RuntimeMaxSec=3600", "OOMScoreAdjust=-900", "LimitCORE=0",
    "NoNewPrivileges=yes", "ProtectSystem=strict", "ProtectHome=tmpfs", "PrivateTmp=yes", "PrivateDevices=yes",
    "PrivateIPC=yes", "ProtectProc=invisible", "ProtectKernelModules=yes", "ProtectKernelTunables=yes",
    "ProtectClock=yes", "LockPersonality=yes", "RestrictSUIDSGID=yes", "RestrictRealtime=yes", "KeyringMode=private",
    "UMask=0077", "TemporaryFileSystem=/mnt:ro", "TemporaryFileSystem=/srv:ro",
    "ReadWritePaths=/var/lib/sr-codex-review /var/lib/sr-imagefirst-autostart -/var/lib/sr-design-cycle",
    "NetworkNamespacePath=/run/netns/srjail",
    "BindReadOnlyPaths=/run/sr-jail/resolv.conf:/etc/resolv.conf",
    "SystemCallArchitectures=native",
    "RestrictAddressFamilies=AF_UNIX AF_INET AF_INET6 AF_NETLINK",
    "SystemCallFilter=~io_uring_setup io_uring_enter io_uring_register syslog ptrace process_vm_readv process_vm_writev",
    "SystemCallErrorNumber=EPERM",
    "IPAddressAllow=127.0.0.0/8 ::1/128 198.51.100.53/32",
    "IPAddressDeny=10.0.0.0/8 172.16.0.0/12 192.168.0.0/16 169.254.0.0/16 100.64.0.0/10 fc00::/7 fe80::/10",
    f"LoadCredential=cw-ro:{STATE}/gw-secrets/cw-ro",
    f"LoadCredential=cw-out:{STATE}/gw-secrets/cw-out",
]

# mounts both sandboxes need; nothing else of the host is visible
BASE_BWRAP = [
    "--die-with-parent", "--new-session", "--unshare-pid", "--unshare-ipc", "--unshare-uts", "--unshare-cgroup-try",
    "--cap-drop", "ALL", "--clearenv",
    "--ro-bind", "/usr", "/usr",
    "--symlink", "usr/lib", "/lib", "--symlink", "usr/lib64", "/lib64", "--symlink", "usr/bin", "/bin",
    "--ro-bind", "/etc/ssl", "/etc/ssl", "--ro-bind-try", "/etc/ca-certificates", "/etc/ca-certificates",
    "--ro-bind", "/etc/resolv.conf", "/etc/resolv.conf", "--ro-bind", "/etc/hosts", "/etc/hosts",
    "--ro-bind", "/etc/passwd", "/etc/passwd", "--ro-bind", "/etc/group", "/etc/group",
    "--ro-bind-try", "/etc/nsswitch.conf", "/etc/nsswitch.conf",
    "--proc", "/proc", "--dev", "/dev", "--tmpfs", "/tmp", "--tmpfs", "/dev/shm",
    "--setenv", "PATH", "/usr/bin:/bin", "--setenv", "LANG", "C.UTF-8",
]


def uid_gid(name: str) -> tuple[int, int]:
    try:
        p = pwd.getpwnam(name)
    except KeyError:
        sys.stderr.write(f"PLAN_STOP USER_MISSING {name}\n")
        raise SystemExit(20)
    if p.pw_uid == 0 or p.pw_shell not in ("/usr/sbin/nologin", "/bin/false"):
        sys.stderr.write(f"PLAN_STOP USER_UNSAFE {name}\n")
        raise SystemExit(20)
    return p.pw_uid, p.pw_gid


def compose(release: str, run_id: str, task: str, root: str, uids: tuple[tuple[int, int], tuple[int, int]]) -> dict:
    run_dir = f"{root}{STATE}/runs/{run_id}"
    with open(os.path.join(release, "config/test-prompt.md")) as f:
        prompt = f.read()
    unit = f"sr-codex-review-{run_id}"
    codex_argv = [
        "/usr/bin/bwrap", *BASE_BWRAP,
        "--ro-bind", release, INNER_RELEASE,
        "--bind", f"{root}{STATE}/home", INNER_HOME,
        "--ro-bind", f"{release}/config/config.toml", f"{INNER_HOME}/config.toml",
        "--ro-bind", f"{release}/config/AGENTS.md", f"{INNER_HOME}/AGENTS.md",
        "--ro-bind", f"{release}/config/requirements.toml", "/etc/codex/requirements.toml",
        "--bind", f"{run_dir}/work", "/work", "--chdir", "/work",
        "--setenv", "HOME", INNER_HOME, "--setenv", "CODEX_HOME", INNER_HOME,
        "--", f"{INNER_RELEASE}/codex", "exec", "--skip-git-repo-check", "--sandbox", "read-only", "--cd", "/work", prompt,
    ]
    gateway_argv = [
        "/usr/bin/bwrap", *BASE_BWRAP,
        "--ro-bind", release, INNER_RELEASE,
        "--ro-bind", f"{run_dir}/gateway.json", "/run/gateway.json",
        "--", "/usr/bin/python3", "-I", f"{INNER_RELEASE}/gateway.py", "--config", "/run/gateway.json",
        "--conn-fd", "{conn_fd}", "--key-ro-fd", "{key_ro_fd}", "--key-out-fd", "{key_out_fd}",
    ]
    lib = f"{root}/var/lib"
    spec = {
        "run_id": run_id, "mode": "systemd", "owner_uid": 0,
        "locks": [{"path": f"{lib}/sr-codex-review/run.lock"},
                  {"path": f"{lib}/sr-imagefirst-autostart/autostart.lock"},
                  {"path": f"{lib}/sr-design-cycle/cycle.lock", "if_dir_exists": True}],
        "marker": f"{lib}/sr-codex-review/active",
        "payloads": [
            {"name": "gateway", "uid": uids[1][0], "gid": uids[1][1], "argv": gateway_argv},
            {"name": "codex", "primary": True, "uid": uids[0][0], "gid": uids[0][1], "argv": codex_argv},
        ],
        "wiring": {"gateway": "gateway", "codex": "codex", "codex_fd_number": 63,
                   "credentials": {"ro": "cw-ro", "out": "cw-out"}},
        "seal": f"{release}/seal_exec.py", "python": "/usr/bin/python3",
        "run_timeout_sec": 1800, "drain_sec": 20,
    }
    gateway_config = {"run_id": run_id, "read_room": READ_ROOM, "out_room": OUT_ROOM, "task_id": task,
                      "allowed_files": ALLOWED_FILES, "agent": "Codex", "upstream": "https://mcp.crosswalk.to",
                      "max_calls": 20, "call_timeout_sec": 30}
    systemd_run = ["/usr/bin/systemd-run", "--quiet", "--wait", "--collect", f"--unit={unit}",
                   *[x for p in HARDENING + [f"Environment=SR_REVIEW_UNIT={unit}"] for x in ("-p", p)],
                   "--", "/usr/bin/python3", "-I", f"{release}/guardian.py", f"{run_dir}/spec.json"]
    return {"unit": unit, "systemd_run": systemd_run, "spec": spec, "gateway_config": gateway_config}


def main(argv: list[str]) -> int:
    ap = argparse.ArgumentParser(add_help=False)
    ap.add_argument("--release", required=True)
    ap.add_argument("--run-id", required=True)
    ap.add_argument("--task", required=True)
    ap.add_argument("--test-root", default="")
    ap.add_argument("--test-uids", default="")
    a = ap.parse_args(argv)
    if not RUN_RE.match(a.run_id) or not TASK_RE.match(a.task):
        sys.stderr.write("PLAN_STOP ARGUMENTS\n")
        return 20
    if bool(a.test_root) != bool(a.test_uids):
        sys.stderr.write("PLAN_STOP ARGUMENTS\n")
        return 20
    if a.test_uids:
        c, g = (int(x) for x in a.test_uids.split(":"))
        uids = ((c, c), (g, g))
    else:
        uids = (uid_gid("sr-codexreview"), uid_gid("sr-codexreview-gw"))
    if uids[0][0] == uids[1][0]:
        sys.stderr.write("PLAN_STOP USERS_NOT_DISTINCT\n")
        return 20
    print(json.dumps(compose(a.release, a.run_id, a.task, a.test_root, uids), indent=1))
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
