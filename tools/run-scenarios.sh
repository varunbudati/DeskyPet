#!/usr/bin/env bash
# Runs the simulator's scripted checks in headless Chrome, one after another (parallel runs interfere).
# Serves the repo over http itself unless something already answers on port 8765, and stops only a server it started.
cd "$(dirname "$0")/.." || exit 2
PORT="${PORT:-8765}"
CHROME="${CHROME:-/c/Program Files/Google/Chrome/Application/chrome.exe}"

SERVER_PID=""
if ! curl -s -o /dev/null http://127.0.0.1:$PORT/; then
  python -m http.server $PORT --bind 127.0.0.1 >/dev/null 2>&1 &
  SERVER_PID=$!
  for _ in 1 2 3 4 5 6 7 8 9 10; do curl -s -o /dev/null http://127.0.0.1:$PORT/ && break; sleep 0.5; done
fi
cleanup() { [[ -n "$SERVER_PID" ]] && kill "$SERVER_PID" 2>/dev/null; return 0; }
trap cleanup EXIT

status=0
for spec in "hover-hold 8000" "lost-mouseup 8000" "pin-click 8000" "acc-bounds 20000" "climb-walls 8000" "climb-walls 8000 &look=photo" "photo-loop 9000 &look=photo" "pixel-fallback 8000 &look=photo" "photo-broken 8000 &look=photo" "frame-missing 9000 &look=photo" "photo-picks 45000 &look=photo" "pair-cuddle 8000 &look=photo" "two-pairs 8000 &look=photo" "3d-accessories 200000 &look=3d" "climb-walls 30000 &look=3d" "3d-feet 60000 &look=3d" "3d-held 30000 &look=3d" "3d-size 30000 &look=3d" "3d-context 30000 &look=3d" "3d-fallback 15000 &look=3d&nowebgl=1" "3d-fallback 15000 &look=3d&model=missing" "steer 9000" "shadow 16000" "shadow 16000 &look=photo" "shadow 40000 &look=3d" "shadow 16000 &shadows=0" "snow-prints 95000 &date=2026-12-24" "snow-prints 95000 &date=2026-12-24&look=photo" "snow-prints 95000 &date=2026-12-24&look=3d" "snow-off 20000 &date=2026-06-15" "snow-off 20000 &date=2026-12-24&snow=off" "roam 250000"; do
  set -- $spec
  line=$("$CHROME" --headless=new --disable-gpu --enable-unsafe-swiftshader --use-angle=swiftshader --window-size=1600,900 --virtual-time-budget=$2 --dump-dom "http://127.0.0.1:$PORT/tools/sim.html?scenario=$1&activity=playful$3" 2>/dev/null | grep -oE 'SCENARIO [a-z0-9-]+: (PASS|FAIL)[^<]*')
  echo "${line:-SCENARIO $1: NO RESULT}"
  [[ "$line" == *PASS* ]] || status=1
done
exit $status
