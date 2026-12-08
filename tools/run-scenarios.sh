#!/usr/bin/env bash
# Runs the simulator's scripted checks in headless Chrome. Needs: python -m http.server 8765 from the repo root.
CHROME="${CHROME:-/c/Program Files/Google/Chrome/Application/chrome.exe}"
status=0
for spec in "hover-hold 8000" "lost-mouseup 8000" "pin-click 8000" "photo-loop 9000 &look=photo" "pixel-fallback 8000 &look=photo" "photo-broken 8000 &look=photo" "pair-cuddle 8000 &look=photo" "roam 120000"; do
  set -- $spec
  line=$("$CHROME" --headless=new --disable-gpu --window-size=1600,900 --virtual-time-budget=$2 --dump-dom "http://127.0.0.1:8765/tools/sim.html?scenario=$1&activity=playful$3" 2>/dev/null | grep -oE 'SCENARIO [a-z-]+: (PASS|FAIL)[^<]*')
  echo "${line:-SCENARIO $1: NO RESULT}"
  [[ "$line" == *PASS* ]] || status=1
done
exit $status
