#!/usr/bin/env python3
"""Real-time replacement for chrome --dump-dom --virtual-time-budget.

Virtual time burns its whole budget while the page waits on the network (pdf.js CDN import, worker),
so PDF tests never finish. This drives headless Chrome over --remote-debugging-pipe, polls until
#summary is filled (or a real-time deadline passes), then prints the DOM.
Usage: dump-dom.py CHROME PROFILE_DIR URL [TIMEOUT_SECONDS]
"""
import json, os, select, subprocess, sys, time

chrome, profile, url = sys.argv[1:4]
deadline = time.time() + float(sys.argv[4] if len(sys.argv) > 4 else 90)

c2b_r, c2b_w = os.pipe()  # us -> chrome (chrome fd 3)
b2c_r, b2c_w = os.pipe()  # chrome -> us (chrome fd 4)

def child():
    os.dup2(c2b_r, 3)
    os.dup2(b2c_w, 4)

proc = subprocess.Popen(
    [chrome, "--headless=new", "--disable-gpu", f"--user-data-dir={profile}",
     "--remote-debugging-pipe", url],
    stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
    pass_fds=(3, 4), preexec_fn=child)
os.close(c2b_r); os.close(b2c_w)
rd = os.fdopen(b2c_r, "rb", buffering=0)
buf = b""
_id = 0

def send(method, params=None, session=None):
    global _id, buf
    _id += 1
    msg = {"id": _id, "method": method, "params": params or {}}
    if session: msg["sessionId"] = session
    os.write(c2b_w, json.dumps(msg).encode() + b"\0")
    while True:
        while b"\0" in buf:
            raw, buf = buf.split(b"\0", 1)
            m = json.loads(raw)
            if m.get("id") == _id:
                return m.get("result", {})
        remaining = deadline + 10 - time.time()
        if remaining <= 0 or not select.select([rd], [], [], remaining)[0]:
            raise TimeoutError(f"no answer to {method} (page main thread hung?)")
        chunk = rd.read(65536)
        if not chunk:
            raise EOFError("chrome closed the pipe")
        buf += chunk

def evaluate(sid, expr):
    r = send("Runtime.evaluate", {"expression": expr, "returnByValue": True}, sid)
    return r.get("result", {}).get("value")

out = ""
try:
    sid = None
    while sid is None and time.time() < deadline:
        for t in send("Target.getTargets").get("targetInfos", []):
            if t["type"] == "page" and t["url"].startswith("http"):
                sid = send("Target.attachToTarget", {"targetId": t["targetId"], "flatten": True})["sessionId"]
                break
        else:
            time.sleep(0.2)
    s = ""
    while time.time() < deadline:
        s = evaluate(sid, "(document.getElementById('summary')||{}).textContent||''")
        if s: break
        time.sleep(0.3)
    out = evaluate(sid, "document.documentElement.outerHTML") or ""
finally:
    proc.kill()
    proc.wait()
    # also reap helper processes that share this profile
    subprocess.run(["pkill", "-f", f"--user-data-dir={profile}"], stderr=subprocess.DEVNULL)
sys.stdout.write(out)
if not s:
    sys.stderr.write('dump-dom: #summary never filled before the deadline\n')
    sys.exit(1)
