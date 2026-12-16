#!/usr/bin/env bash
# Usage: scripts/run-tests.sh [filter-substring]
set -u
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PORT=8000
CHROME="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"

serves_root() {  # does the server on $1 serve this checkout?
  local tmp; tmp="$(mktemp "${TMPDIR:-/tmp}/knit-idx.XXXXXX")"
  curl -s -f -o "$tmp" "http://localhost:$1/tests/index.js" && cmp -s "$tmp" "$ROOT/tests/index.js"
  local rc=$?; rm -f "$tmp"; return $rc
}
start_server() {  # $1 = port
  (cd "$ROOT" && nohup python3 -m http.server "$1" >/dev/null 2>&1 &)
  for _ in $(seq 1 50); do
    serves_root "$1" && return 0
    sleep 0.1
  done
  return 1
}

if ! serves_root "$PORT"; then
  if curl -s -o /dev/null "http://localhost:$PORT/"; then
    # Port busy with a foreign server: leave it alone, use a free port.
    PORT="$(python3 -I -c 'import socket;s=socket.socket();s.bind(("127.0.0.1",0));print(s.getsockname()[1])')"
  fi
  start_server "$PORT" || { echo "could not start http.server on port $PORT"; exit 1; }
fi

PROFILE="$(mktemp -d "${TMPDIR:-/tmp}/knit-tests.XXXXXX")"
trap 'rm -rf "$PROFILE"' EXIT
FILTER_Q=""
[ -n "${1:-}" ] && FILTER_Q="?filter=$1"

# Real-time poll over the DevTools pipe (virtual time burns its budget while pdf.js loads from the CDN).
DOM="$(python3 -I "$ROOT/scripts/dump-dom.py" "$CHROME" "$PROFILE" \
  "http://localhost:$PORT/tests/test.html$FILTER_Q" 90 2>/dev/null)"

printf '%s' "$DOM" | python3 -I -c '
import sys, re, html
dom = sys.stdin.read()
m = re.search(r"<div id=\"summary\">(.*?)</div>", dom, re.S)
summary = html.unescape(m.group(1)).strip() if m else ""
fm = re.search(r"<div id=\"failures\">(.*)</div>\s*<script", dom, re.S)
fails = []
if fm:
    fails = [html.unescape(x).strip() for x in re.findall(r"<div[^>]*>(.*?)</div>", fm.group(1), re.S)]
if not summary:
    print("SUMMARY MISSING (tests did not finish or page failed to load)")
    for f in fails: print("FAIL: " + f)
    sys.exit(1)
print(summary)
for f in fails: print("FAIL: " + f)
sm = re.search(r"(\d+) failed", summary)
sys.exit(1 if (not sm or int(sm.group(1)) > 0) else 0)
'
