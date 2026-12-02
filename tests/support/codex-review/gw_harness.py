#!/usr/bin/python3 -I
"""Gateway + relay harness — T0 only.

    gw_harness.py <gateway-config> <key-ro-file> <key-out-file> <requests.jsonl> [--direct]

Plays the guardian's wiring for one session: a socketpair, one pipe per key, gateway.py on one end and (unless
--direct) relay.py on the other, as Codex would start it. Sends every request line to the relay's stdin, reads
one answer per request that has an id, then closes. Prints one JSON object: replies, gateway_rc, gateway_stderr.
"""
import json
import os
import socket
import subprocess
import sys

D = os.path.join(os.path.dirname(os.path.abspath(__file__)), "../../../scripts/codex-review")
cfg, kro, kout, reqs = sys.argv[1:5]
direct = "--direct" in sys.argv
gw_end, cx_end = socket.socketpair()
pipes = []
for path in (kro, kout):
    r, w = os.pipe()
    with open(path, "rb") as f:
        os.write(w, f.read())
    os.close(w)
    pipes.append(r)
gw = subprocess.Popen(["/usr/bin/python3", "-I", f"{D}/gateway.py", "--config", cfg, "--conn-fd", str(gw_end.fileno()),
                       "--key-ro-fd", str(pipes[0]), "--key-out-fd", str(pipes[1])],
                      pass_fds=(gw_end.fileno(), *pipes), stderr=subprocess.PIPE, env={"PATH": "/usr/bin:/bin"})
gw_end.close()
for p in pipes:
    os.close(p)
lines = [l for l in open(reqs, "rb").read().split(b"\n") if l.strip()]
expect = 0
for l in lines:
    try:
        m = json.loads(l)
        if isinstance(m, dict) and m.get("id") is not None or not isinstance(m, dict):
            expect += 1
    except ValueError:
        expect += 1
replies = []
if direct:
    cx_end.sendall(b"\n".join(lines) + b"\n")
    f = cx_end.makefile("rb")
    for _ in range(expect):
        line = f.readline()
        if not line:
            break
        replies.append(json.loads(line))
    f.close()  # the file object holds its own reference: shut the socket down so the gateway sees EOF
    cx_end.shutdown(socket.SHUT_RDWR)
    cx_end.close()
else:
    relay = subprocess.Popen(["/usr/bin/python3", "-I", f"{D}/relay.py", "--fd", str(cx_end.fileno())],
                             pass_fds=(cx_end.fileno(),), stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                             env={"PATH": "/usr/bin:/bin"})
    cx_end.close()
    relay.stdin.write(b"\n".join(lines) + b"\n")
    relay.stdin.flush()
    for _ in range(expect):
        line = relay.stdout.readline()
        if not line:
            break
        replies.append(json.loads(line))
    relay.stdin.close()
    relay.wait(timeout=20)
err = gw.stderr.read().decode()
rc = gw.wait(timeout=20)
print(json.dumps({"replies": replies, "gateway_rc": rc, "gateway_stderr": err}))
