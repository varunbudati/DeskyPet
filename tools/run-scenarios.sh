#!/usr/bin/env bash
# Runs the simulator's scripted checks in headless Chrome, one after another (parallel runs interfere).
# Serves the repo over http itself unless something already answers on port 8765, and stops only a server it started.
cd "$(dirname "$0")/.." || exit 2
PORT="${PORT:-8765}"
CHROME="${CHROME:-/c/Program Files/Google/Chrome/Application/chrome.exe}"

SERVER_PID=""
if ! curl -s -o /dev/null http://127.0.0.1:$PORT/; then
  python tools/serve.py $PORT >/dev/null 2>&1 &
  SERVER_PID=$!
  for _ in 1 2 3 4 5 6 7 8 9 10; do curl -s -o /dev/null http://127.0.0.1:$PORT/ && break; sleep 0.5; done
fi
PAGE_FILE="$(mktemp)"
LOG_FILE="$(mktemp)"
cleanup() { rm -f "$PAGE_FILE" "$LOG_FILE"; [[ -n "$SERVER_PID" ]] && kill "$SERVER_PID" 2>/dev/null; return 0; }
trap cleanup EXIT

# One scenario in headless Chrome: its SCENARIO line. A page that never answered (no line: on a busy PC Windows now and then
# refuses the page one of its files) gets one more go, said on stderr; a scenario that ran and failed is never run again.
scenario() {
  local out try
  for try in 1 2; do
    "$CHROME" --headless=new --disable-gpu --enable-unsafe-swiftshader --use-angle=swiftshader --window-size=1600,900 --virtual-time-budget=$2 --dump-dom "http://127.0.0.1:$PORT/tools/sim.html?scenario=$1&activity=playful$3" 2>"$LOG_FILE" >"$PAGE_FILE"
    out=$(grep -oE 'SCENARIO [a-z0-9-]+: (PASS|FAIL)[^<]*' "$PAGE_FILE")
    [[ -n "$out" || $try == 2 ]] && break
    echo "  ($1: no result; running it again)" >&2
  done
  # CHECK_OUT=<folder> (CI sets it): keep the page dump and the end of Chrome's log of a scenario that did not pass.
  if ! passed "$out" && [[ -n "${CHECK_OUT:-}" ]]; then
    local tag="scenario-$1-$(printf '%s' "$3" | tr -c 'a-z0-9\n' '_')"
    mkdir -p "$CHECK_OUT"
    cp "$PAGE_FILE" "$CHECK_OUT/$tag.page.html"; tail -n 40 "$LOG_FILE" > "$CHECK_OUT/$tag.chrome.log"
  fi
  echo "$out"
}

# A result counts only when the line starts with "SCENARIO <name>: PASS": a FAIL message that mentions PASS is a failure.
passed() { [[ "$1" =~ ^SCENARIO\ [a-z0-9-]+:\ PASS ]]; }

status=0
for spec in "hover-hold 8000" "lost-mouseup 8000" "pin-click 8000" "acc-bounds 20000" "climb-walls 8000" "climb-walls 8000 &look=photo" "photo-loop 9000 &look=photo" "pixel-fallback 8000 &look=photo" "photo-broken 8000 &look=photo" "frame-missing 9000 &look=photo" "photo-picks 45000 &look=photo" "pair-cuddle 8000 &look=photo" "two-pairs 8000 &look=photo" "3d-accessories 200000 &look=3d" "climb-walls 30000 &look=3d" "3d-feet 60000 &look=3d&seasonal=0" "3d-held 30000 &look=3d" "3d-size 30000 &look=3d" "3d-context 30000 &look=3d" "3d-fallback 15000 &look=3d&nowebgl=1" "3d-fallback 15000 &look=3d&model=missing" "steer 9000" "shadow 16000" "shadow 16000 &look=photo" "shadow 40000 &look=3d" "shadow 16000 &shadows=0" "snow-prints 95000 &date=2026-12-24" "snow-prints 95000 &date=2026-12-24&look=photo" "snow-prints 95000 &date=2026-12-24&look=3d" "snow-pile 30000 &date=2026-12-24&snowing=1&seed=5" "snow-pile 30000 &date=2026-12-24&snowing=0&seed=5" "snow-off 20000 &date=2026-06-15" "snow-off 20000 &date=2026-12-24&snow=off" "snow-fall 60000 &date=2026-12-24" "snow-fall 60000 &date=2026-12-24&look=photo" "snow-fall-off 30000 &date=2026-12-24&fall=off" "snow-fall-off 30000 &date=2026-12-24&fall=showers" "snow-fall-off 30000 &date=2026-12-24&reduce=1" "snow-fall-off 30000 &date=2026-12-24&saver=1" "snow-fall-off 30000 &date=2026-06-15" "snow-fall-rate 15000 &date=2026-12-24" "snow-fall-regrade 40000 &date=2026-12-24" "snow-fall-rate 15000 &date=2026-12-24&graphics=balanced" "snow-fall-rate 15000 &date=2026-12-24&graphics=smooth" "snow-fall-rate 15000 &date=2026-12-24&graphics=smooth&look=photo" "snow-fall 60000 &date=2026-12-24&graphics=smooth" "snow-fall-off 30000 &date=2026-12-24&fall=off&graphics=smooth" "snow-fall-off 30000 &date=2026-12-24&reduce=1&graphics=smooth" "snow-fall-off 30000 &date=2026-12-24&saver=1&graphics=smooth" "snow-fall-off 30000 &date=2026-06-15&graphics=smooth" "roam 250000" "friends-play 180000 &only=mc&bond=60&seed=11&personalities=molly:balanced,ciggy:balanced" "personality 20000 &personalities=molly:zoomies,ciggy:shy&pumpkin=0&seed=3"; do   # T1 friends, then T2 personalities (a zoomies cat and a shy cat)
  set -- $spec
  line=$(scenario "$1" "$2" "$3")
  echo "${line:-SCENARIO $1: NO RESULT}"
  passed "$line" || status=1
done
# T3 presence: night makes them sleepy (X: with the starters' real personalities, curious Molly and clingy Ciggy: the night weights now win over their characters); you leave, they curl up; you come back with the pointer, they wake and one trots over.
for spec in "day-night 260000 &hour=23&date=2026-06-15&seed=3" "you-come-back 60000 &idle=1&pumpkin=0"; do
  set -- $spec
  line=$(scenario "$1" "$2" "$3")
  echo "${line:-SCENARIO $1: NO RESULT}"
  passed "$line" || status=1
done
# T9 bird: a bird visit in each look (the overlay extra loads by dynamic import, draws the bird, the cats freeze and creep, it leaves before a pounce).
for spec in "bird-visit 45000 &only=mc&personalities=molly:balanced,ciggy:balanced&friends=off&seed=5" "bird-visit 45000 &look=photo&only=mc&personalities=molly:balanced,ciggy:balanced&friends=off&seed=5" "bird-visit 60000 &look=3d&only=mc&personalities=molly:balanced,ciggy:balanced&friends=off&seed=5"; do
  set -- $spec
  line=$(scenario "$1" "$2" "$3")
  echo "${line:-SCENARIO $1: NO RESULT}"
  passed "$line" || status=1
done
# Cat facts: the bubble in each look, and every way it must stay away.
for spec in "cat-fact 60000 &only=mc&personalities=molly:balanced,ciggy:balanced&friends=off&seed=5" "cat-fact 60000 &look=photo&only=mc&personalities=molly:balanced,ciggy:balanced&friends=off&seed=5" "cat-fact 90000 &look=3d&only=mc&personalities=molly:balanced,ciggy:balanced&friends=off&seed=5" "cat-fact-off 150000 &only=mc&personalities=molly:balanced,ciggy:balanced&friends=off&seed=5"; do
  set -- $spec
  line=$(scenario "$1" "$2" "$3")
  echo "${line:-SCENARIO $1: NO RESULT}"
  passed "$line" || status=1
done
# S1 surprises: the snow plough and the shooting star in each look (the extras load by dynamic import and draw; the drift thins; the gates refuse), the Surprises switch off, and Play > Surprise me.
for spec in "plough-run 60000 &date=2026-12-24&snowing=0&seed=5&only=mc&personalities=molly:balanced,ciggy:balanced&friends=off" "plough-run 60000 &look=photo&date=2026-12-24&snowing=0&seed=5&only=mc&personalities=molly:balanced,ciggy:balanced&friends=off" "plough-run 90000 &look=3d&date=2026-12-24&snowing=0&seed=5&only=mc&personalities=molly:balanced,ciggy:balanced&friends=off" "star-streak 30000 &hour=2&date=2026-12-24&seed=5&only=mc&personalities=molly:balanced,ciggy:balanced&friends=off" "star-streak 30000 &look=photo&hour=2&date=2026-12-24&seed=5&only=mc&personalities=molly:balanced,ciggy:balanced&friends=off" "star-streak 60000 &look=3d&hour=2&date=2026-12-24&seed=5&only=mc&personalities=molly:balanced,ciggy:balanced&friends=off" "surprises-off 40000 &date=2026-12-24&snowing=0&hour=2&surprises=off&seed=5&only=mc&personalities=molly:balanced,ciggy:balanced&friends=off" "surprises-off 40000 &date=2026-12-24&snowing=0&hour=2&seed=5&only=mc&personalities=molly:balanced,ciggy:balanced&friends=off" "surprise-me 90000 &date=2026-12-24&snowing=0&seed=5&only=mc&personalities=molly:balanced,ciggy:balanced&friends=off"; do
  set -- $spec
  line=$(scenario "$1" "$2" "$3")
  echo "${line:-SCENARIO $1: NO RESULT}"
  passed "$line" || status=1
done
# S2 Santa: the sleigh in each look, then every way it must not happen, then every way it must stop. (&stage=clean: one wide screen, so a ride is long enough; the default sim screen is 720 px.)
for spec in "santa-ride 60000 &date=2026-12-24&only=mc&personalities=molly:balanced,ciggy:balanced&friends=off&seed=5&stage=clean&windows=0" "santa-ride 60000 &look=photo&date=2026-12-24&only=mc&personalities=molly:balanced,ciggy:balanced&friends=off&seed=5&stage=clean&windows=0" "santa-ride 90000 &look=3d&date=2026-12-24&only=mc&personalities=molly:balanced,ciggy:balanced&friends=off&seed=5&stage=clean&windows=0" "santa-off 40000 &date=2026-12-24&only=mc&personalities=molly:balanced,ciggy:balanced&friends=off&seed=5&stage=clean&windows=0&surprises=off" "santa-off 40000 &date=2026-12-24&only=mc&personalities=molly:balanced,ciggy:balanced&friends=off&seed=5&stage=clean&windows=0&reduce=1" "santa-off 40000 &date=2026-12-27&only=mc&personalities=molly:balanced,ciggy:balanced&friends=off&seed=5&stage=clean&windows=0" "santa-off 40000 &date=2026-12-19&only=mc&personalities=molly:balanced,ciggy:balanced&friends=off&seed=5&stage=clean&windows=0" "santa-off 40000 &date=2026-12-24&only=mc&personalities=molly:balanced,ciggy:balanced&friends=off&seed=5&stage=clean&windows=0&events=%5B%7B%22t%22%3A0.5%2C%22op%22%3A%22away%22%2C%22on%22%3Atrue%7D%5D" "santa-off 40000 &date=2026-12-24&only=mc&personalities=molly:balanced,ciggy:balanced&friends=off&seed=5&stage=clean&windows=0&events=%5B%7B%22t%22%3A0.5%2C%22op%22%3A%22quiet%22%7D%5D" "santa-off 40000 &date=2026-12-24&only=mc&personalities=molly:balanced,ciggy:balanced&friends=off&seed=5&stage=clean&windows=0&events=%5B%7B%22t%22%3A0.5%2C%22op%22%3A%22pause%22%2C%22on%22%3Atrue%7D%5D" "santa-abort 60000 &date=2026-12-24&only=mc&personalities=molly:balanced,ciggy:balanced&friends=off&seed=5&stage=clean&windows=0&santa=1&santagather=1&events=%5B%7B%22t%22%3A9%2C%22op%22%3A%22quiet%22%7D%5D" "santa-abort 60000 &date=2026-12-24&only=mc&personalities=molly:balanced,ciggy:balanced&friends=off&seed=5&stage=clean&windows=0&santa=1&santagather=1&events=%5B%7B%22t%22%3A9%2C%22op%22%3A%22away%22%2C%22on%22%3Atrue%7D%5D" "santa-abort 60000 &date=2026-12-24&only=mc&personalities=molly:balanced,ciggy:balanced&friends=off&seed=5&stage=clean&windows=0&santa=1&santagather=1&events=%5B%7B%22t%22%3A9%2C%22op%22%3A%22pause%22%2C%22on%22%3Atrue%7D%5D" "santa-abort 60000 &date=2026-12-24&only=mc&personalities=molly:balanced,ciggy:balanced&friends=off&seed=5&stage=clean&windows=0&santa=1&santagather=1&events=%5B%7B%22t%22%3A9%2C%22op%22%3A%22reduce%22%2C%22on%22%3Atrue%7D%5D"; do
  set -- $spec
  line=$(scenario "$1" "$2" "$3")
  echo "${line:-SCENARIO $1: NO RESULT}"
  passed "$line" || status=1
done
# T4 windowplay: lying in wait is clipped at the window edge (both sides, so both facings) and the hidden half takes no clicks, in every look.
for spec in "ambush-clip 12000 &personalities=molly:balanced,ciggy:balanced" "ambush-clip 12000 &look=photo&personalities=molly:balanced,ciggy:balanced" "ambush-clip 40000 &look=3d&personalities=molly:balanced,ciggy:balanced"; do
  set -- $spec
  line=$(scenario "$1" "$2" "$3")
  echo "${line:-SCENARIO $1: NO RESULT}"
  passed "$line" || status=1
done
# T5 bed: the cat bed in each look (painted behind the cats, a cat curls up raised in it, the second takes the other place, clicks go through, placing moves it).
for spec in "cat-bed 150000 &only=mc&personalities=molly:balanced,ciggy:balanced&friends=off&seed=7" "cat-bed 150000 &look=photo&only=mc&personalities=molly:balanced,ciggy:balanced&friends=off&seed=7" "cat-bed 180000 &look=3d&only=mc&personalities=molly:balanced,ciggy:balanced&friends=off&seed=7"; do
  set -- $spec
  line=$(scenario "$1" "$2" "$3")
  echo "${line:-SCENARIO $1: NO RESULT}"
  passed "$line" || status=1
done
# T8 focus: a compressed focus session (a minute is 2 s) in each look: they sleep at the left edge, the ring empties, the cue at the end, the break ends by itself.
for spec in "focus-session 250000 &only=mc&personalities=molly:balanced,ciggy:balanced&friends=off&seed=5" "focus-session 250000 &look=photo&only=mc&personalities=molly:balanced,ciggy:balanced&friends=off&seed=5" "focus-session 300000 &look=3d&only=mc&personalities=molly:balanced,ciggy:balanced&friends=off&seed=5"; do
  set -- $spec
  line=$(scenario "$1" "$2" "$3")
  echo "${line:-SCENARIO $1: NO RESULT}"
  passed "$line" || status=1
done
# T7 laser: the dot (drawn from the pointer feed, above the cats, taking no click), the chase, and the cats standing clear of the pointer (the overlay's own hit test), in each look.
for spec in "laser-chase 60000 &only=mc&personalities=molly:balanced,ciggy:balanced&friends=off&seed=5" "laser-chase 60000 &look=photo&only=mc&personalities=molly:balanced,ciggy:balanced&friends=off&seed=5" "laser-chase 90000 &look=3d&only=mc&personalities=molly:balanced,ciggy:balanced&friends=off&seed=5"; do   # T7 laser
  set -- $spec
  line=$(scenario "$1" "$2" "$3")
  echo "${line:-SCENARIO $1: NO RESULT}"
  passed "$line" || status=1
done
exit $status
