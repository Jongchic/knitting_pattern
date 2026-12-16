#!/usr/bin/env bash
# Usage: scripts/run-tests.sh [filter-substring]
set -u
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PORT=8000
CHROME="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"

if ! curl -s -o /dev/null "http://localhost:$PORT/"; then
  (cd "$ROOT" && nohup python3 -m http.server "$PORT" >/dev/null 2>&1 &)
  for _ in $(seq 1 50); do
    curl -s -o /dev/null "http://localhost:$PORT/" && break
    sleep 0.1
  done
fi

PROFILE="$(mktemp -d "${TMPDIR:-/tmp}/knit-tests.XXXXXX")"
trap 'rm -rf "$PROFILE"' EXIT
FILTER_Q=""
[ -n "${1:-}" ] && FILTER_Q="?filter=$1"

DOM="$("$CHROME" --headless=new --disable-gpu --user-data-dir="$PROFILE" \
  --virtual-time-budget=30000 --dump-dom \
  "http://localhost:$PORT/tests/test.html$FILTER_Q" 2>/dev/null)"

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
