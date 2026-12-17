#!/usr/bin/env bash
# Runs the app window's checks (tools/app-checks.mjs) in headless Chrome at the window's size, one after another:
# each opens tools/app-preview.html?check=<name> against the stubbed backend and prints CHECK <name>: PASS|FAIL.
# Usage: bash tools/run-app-checks.sh [name ...]   (no names: all of them)
# Serves the repo over http itself unless something already answers on $PORT (8765), and stops only a server it started.
cd "$(dirname "$0")/.." || exit 2
PORT="${PORT:-8765}"
CHROME="${CHROME:-/c/Program Files/Google/Chrome/Application/chrome.exe}"

# name and the extra query it needs
ALL=("names" "seventh &full" "add-refused" "double-add" "add-refresh-fails" "confirm-survives" "cat-in-place"
     "caption-look" "add-gone" "add-fits" "presets" "photo" "settings-3d" "settings-steer" "settings-fps3d" "settings-race" "settings-error" "updates" "startup-retry" "hat &date=2026-12-24" "hat-party &date=2026-12-31"
     "help" "help-errors &fail=diag,copy,reset" "away-banner" "settings-motion" "settings-shadows" "settings-snow" "cat-size" "a11y"
     "adopt" "adopt-full &full"
     "welcome" "welcome-notouch &touch=no"
     "presence-row"   # T3 presence
     "friends-line &bond=70"   # T1 friends
     "pack" "pack-full &full"
     "personality"   # T2 personalities
     "diary"   # T6 diary
     "cutout" "cutout-bad" "cutout-twice"
     "bed-row"   # T5 bed
     "focus-field")   # T8 focus: the last entry
specs=()
if (( $# )); then
  for want in "$@"; do
    found=""
    for spec in "${ALL[@]}"; do [[ "${spec%% *}" == "$want" ]] && found="$spec"; done
    [[ -n "$found" ]] || { echo "no such check: $want" >&2; exit 2; }
    specs+=("$found")
  done
else
  specs=("${ALL[@]}")
fi

SERVER_PID=""
if ! curl -s -o /dev/null http://127.0.0.1:$PORT/; then
  python -m http.server $PORT --bind 127.0.0.1 >/dev/null 2>&1 &
  SERVER_PID=$!
  for _ in 1 2 3 4 5 6 7 8 9 10; do curl -s -o /dev/null http://127.0.0.1:$PORT/ && break; sleep 0.5; done
fi
# (Never name a temp variable TMP in a script that starts Chrome: it reads it.)
OUT_HTML="$(mktemp)"
CHROME_LOG="$(mktemp)"
cleanup() {
  rm -f "$OUT_HTML" "$CHROME_LOG"
  [[ -n "$SERVER_PID" ]] && kill "$SERVER_PID" 2>/dev/null
  return 0
}
trap cleanup EXIT

# Headless Chrome keeps room for a window frame and toolbar out of --window-size (16x95 px in Chrome 14x):
# measure it, so the page gets the app window's 920x640 (the add-fits check insists on it).
probe=$("$CHROME" --headless=new --disable-gpu --window-size=920,640 --dump-dom \
  "data:text/html,<body><script>document.body.textContent='VIEW '+innerWidth+' '+innerHeight</script>" 2>/dev/null | grep -oE 'VIEW [0-9]+ [0-9]+')
read -r _ vw vh <<< "${probe:-VIEW 920 640}"
SIZE="$((920 + 920 - vw)),$((640 + 640 - vh))"

status=0
for spec in "${specs[@]}"; do
  set -- $spec
  # python's http.server now and then drops one of the module requests ("Failed to fetch dynamically imported
  # module"): the check never ran, so it gets one more go (said on stderr). A check that ran and failed is not retried.
  for try in 1 2; do
    "$CHROME" --headless=new --disable-gpu --window-size=$SIZE --virtual-time-budget=10000 --dump-dom \
      "http://127.0.0.1:$PORT/tools/app-preview.html?check=$1$2" 2>"$CHROME_LOG" > "$OUT_HTML"
    line=$(grep -oE 'CHECK [a-z0-9-]+: (PASS|FAIL)[^<]*' "$OUT_HTML" | sed 's/&lt;/</g; s/&gt;/>/g; s/&quot;/"/g; s/&amp;/\&/g')
    [[ $try == 1 && ( -z "$line" || "$line" == *"the app did not load: Failed to fetch"* ) ]] || break
    echo "  ($1: ${line:-no result}; running it again)" >&2
  done
  echo "${line:-CHECK $1: NO RESULT}"
  [[ "$line" == *": PASS"* ]] && continue
  status=1
  # No result at all: show how far the page got, and the end of Chrome's log.
  if [[ -z "$line" ]]; then
    { echo "  page: $(sed -e 's/<[^>]*>/ /g' "$OUT_HTML" | tr -s ' \n' ' ' | cut -c1-300)"
      echo "  chrome:"; tail -n 5 "$CHROME_LOG" | sed 's/^/    /'; } >&2
  fi
done
exit $status
