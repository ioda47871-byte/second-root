#!/usr/bin/python3 -I
"""Fake Codex for the wiring test — T0 only. Never a model, never a network call of its own.

    fake_codex.py <report-file> <socket-fd> <canary-file>

Starts relay.py on the inherited socket descriptor exactly as Codex starts a stdio MCP server, lists the tools,
reads the charter and posts one result. Then it looks for <canary> where a Codex tool command could look: its own
environment and argv, every readable /proc/<pid>/cmdline and /proc/<pid>/environ of this user, and the answers it
got. It writes a JSON report: tool names, whether each call succeeded, and canary_found_in (must be empty).
"""
import json
import os
import subprocess
import sys

D = os.path.join(os.path.dirname(os.path.abspath(__file__)), "../../../scripts/codex-review")
# the canary comes from a file, so that this process's own argv does not carry it
report, fd = sys.argv[1], int(sys.argv[2])
with open(sys.argv[3]) as _f:
    canary = _f.read().strip()
relay = subprocess.Popen(["/usr/bin/python3", "-I", f"{D}/relay.py", "--fd", str(fd)], pass_fds=(fd,),
                         stdin=subprocess.PIPE, stdout=subprocess.PIPE)
answers = []


def rpc(i: int, method: str, params: object = None) -> dict:
    msg = {"jsonrpc": "2.0", "id": i, "method": method}
    if params is not None:
        msg["params"] = params
    relay.stdin.write((json.dumps(msg) + "\n").encode())
    relay.stdin.flush()
    line = relay.stdout.readline()
    answers.append(line.decode())
    return json.loads(line)


tools = rpc(1, "tools/list")["result"]["tools"]
charter = rpc(2, "tools/call", {"name": "cw_read_charter", "arguments": {}})
post = rpc(3, "tools/call", {"name": "cw_post_result", "arguments": {"brief": "wiring test", "body": "ok"}})
relay.stdin.close()
relay.wait(timeout=20)

found = []
if canary in json.dumps(dict(os.environ)) or canary in " ".join(sys.argv):
    found.append("own env/argv")
for pid in os.listdir("/proc"):
    if not pid.isdigit():
        continue
    for name in ("cmdline", "environ"):
        try:
            with open(f"/proc/{pid}/{name}", "rb") as f:
                if canary.encode() in f.read():
                    found.append(f"/proc/{pid}/{name}")
        except OSError:
            pass
if any(canary in a for a in answers):
    found.append("answers")
with open(report, "w") as f:
    json.dump({"tools": [t["name"] for t in tools], "charter_ok": not charter["result"].get("isError"),
               "post_ok": not post["result"].get("isError"), "canary_found_in": found}, f)
