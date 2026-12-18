#!/usr/bin/env bash
# Pixel snapshot check. Usage: bash tools/check-pixels.sh baseline|compare
#   baseline  render every cat/pose/face/t and write test/fixtures/pixel-baseline.json
#   compare   render again and diff against the baseline (non-zero exit if any differ)
# PIXEL_API picks the renderer API under test: design (default; kind was removed with the design refactor). Needs headless Chrome and node.
# PIXEL_BUDGET=<ms> is the page's virtual-time budget (default 20000; the page waits on real fetches, so a slow runner needs more; it costs nothing when the page finishes early).
# The page says how many renders to expect (<pre id="expected">); the script checks the count it got against that.
cd "$(dirname "$0")/.." || exit 2
MODE="$1"
API="${PIXEL_API:-design}"
PORT="${PORT:-8765}"
CHROME="${CHROME:-/c/Program Files/Google/Chrome/Application/chrome.exe}"
BASE=test/fixtures/pixel-baseline.json
[[ "$MODE" == baseline || "$MODE" == compare ]] || { echo "usage: bash tools/check-pixels.sh baseline|compare" >&2; exit 2; }

# Serve the repo over http unless something already answers; stop only a server this script started.
SERVER_PID=""
if ! curl -s -o /dev/null http://127.0.0.1:$PORT/; then
  python tools/serve.py $PORT >/dev/null 2>&1 &
  SERVER_PID=$!
  for _ in 1 2 3 4 5 6 7 8 9 10; do curl -s -o /dev/null http://127.0.0.1:$PORT/ && break; sleep 0.5; done
fi

OUT_HTML="$(mktemp)"
CHROME_LOG="$(mktemp)"
cleanup() {
  rm -f "$OUT_HTML" "$OUT_HTML.json" "$CHROME_LOG"
  [[ -n "$SERVER_PID" ]] && kill "$SERVER_PID" 2>/dev/null
  return 0
}
trap cleanup EXIT

# Chrome's stderr goes to a log that is shown only when the run fails.
# (Never name a temp variable TMP in a script that starts Chrome: it reads it.)
# With CHECK_OUT set (CI) Chrome also logs the page's console, so a failed run shows why the page did not finish.
LOGFLAGS=(); [[ -n "${CHECK_OUT:-}" ]] && LOGFLAGS=(--enable-logging=stderr --v=0)
"$CHROME" --headless=new --disable-gpu --window-size=800,600 --virtual-time-budget=${PIXEL_BUDGET:-20000} "${LOGFLAGS[@]}" --dump-dom \
  "http://127.0.0.1:$PORT/tools/pixel-snapshots.html?api=$API" 2>"$CHROME_LOG" | cat > "$OUT_HTML"

fail() {
  echo "$1" >&2
  if [[ -n "${CHECK_OUT:-}" ]]; then   # CI keeps these when the run fails
    mkdir -p "$CHECK_OUT"; cp "$OUT_HTML" "$CHECK_OUT/pixels.page.html"; tail -n 40 "$CHROME_LOG" > "$CHECK_OUT/pixels.chrome.log"
  fi
  echo "--- chrome stderr ---" >&2
  cat "$CHROME_LOG" >&2
  exit 1
}

# Validate the page output, write the hashes to $OUT_HTML.json and print how many there are.
COUNT=$(node -e '
  const fs = require("fs");
  const html = fs.readFileSync(process.argv[1], "utf8");
  const m = html.match(/<pre id="out">([\s\S]*?)<\/pre>/);
  if (!m) { console.error("FAIL: <pre id=out> missing from page output"); process.exit(1); }
  const text = m[1].replace(/&quot;/g, "\"").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
  let obj;
  try { obj = JSON.parse(text); } catch { console.error("FAIL: page did not produce JSON: " + text.slice(0, 200)); process.exit(1); }
  const e = html.match(/<pre id="expected"[^>]*>([0-9]+)<\/pre>/);
  if (!e) { console.error("FAIL: <pre id=expected> missing from page output"); process.exit(1); }
  const n = Object.keys(obj).length;
  if (n !== Number(e[1])) { console.error("FAIL: page promised " + e[1] + " keys, got " + n); process.exit(1); }
  fs.writeFileSync(process.argv[2], JSON.stringify(obj, null, 1) + "\n");
  console.log(n);
' "$OUT_HTML" "$OUT_HTML.json") || fail "FAIL: could not read the pixel snapshots"

if [[ "$MODE" == baseline ]]; then
  mkdir -p test/fixtures && cp "$OUT_HTML.json" "$BASE"
  echo "BASELINE: wrote $COUNT hashes to $BASE"
  exit 0
fi

[[ -f "$BASE" ]] || { echo "FAIL: $BASE missing; run baseline first" >&2; exit 1; }
node -e '
  const fs = require("fs");
  const a = JSON.parse(fs.readFileSync(process.argv[1], "utf8")), b = JSON.parse(fs.readFileSync(process.argv[2], "utf8"));
  const diff = Object.keys(a).filter((k) => a[k] !== b[k]);
  const missing = Object.keys(b).filter((k) => !(k in a));
  console.log("PIXELS: " + (Object.keys(a).length - diff.length) + " identical, " + (diff.length + missing.length) + " different");
  for (const k of [...diff, ...missing]) console.log("  " + k);
  process.exit(diff.length + missing.length ? 1 : 0);
' "$BASE" "$OUT_HTML.json"
