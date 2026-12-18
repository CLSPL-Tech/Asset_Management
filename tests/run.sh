#!/bin/sh
# Runs every browser test against the app in ../src with a mocked Supabase.
# Needs Node and the Playwright package (set PLAYWRIGHT_PATH if it is not installed normally).
cd "$(dirname "$0")/../src" || exit 1
python3 -m http.server 8731 >/dev/null 2>&1 &
SERVER=$!
trap 'kill $SERVER 2>/dev/null' EXIT
sleep 1
FAIL=0
for t in ../tests/ui*.js; do
  echo "== $t"
  node "$t" > /tmp/test_out.txt 2>&1 || { FAIL=1; echo "FAILED"; tail -5 /tmp/test_out.txt; }
  grep -i "pageerror\|page error" /tmp/test_out.txt && FAIL=1
done
node ../tests/unit.js
exit $FAIL
