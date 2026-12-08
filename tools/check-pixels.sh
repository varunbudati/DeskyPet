#!/usr/bin/env bash
# Pixel snapshot check. Usage: bash tools/check-pixels.sh baseline|compare
#   baseline  render every cat/pose/face/t and write test/fixtures/pixel-baseline.json
#   compare   render again and diff against the baseline (non-zero exit if any differ)
# PIXEL_API picks the renderer API under test: design (default; kind was removed with the design refactor). Needs headless Chrome and node.
cd "$(dirname "$0")/.." || exit 2
MODE="$1"
API="${PIXEL_API:-design}"
CHROME="${CHROME:-/c/Program Files/Google/Chrome/Application/chrome.exe}"
BASE=test/fixtures/pixel-baseline.json
EXPECTED=448
[[ "$MODE" == baseline || "$MODE" == compare ]] || { echo "usage: bash tools/check-pixels.sh baseline|compare" >&2; exit 2; }

if ! curl -s -o /dev/null http://127.0.0.1:8765/; then
  python -m http.server 8765 >/dev/null 2>&1 &
  for _ in 1 2 3 4 5 6 7 8 9 10; do curl -s -o /dev/null http://127.0.0.1:8765/ && break; sleep 0.5; done
fi

OUT_HTML="$(mktemp)"
trap 'rm -f "$OUT_HTML"' EXIT
"$CHROME" --headless=new --disable-gpu --window-size=800,600 --virtual-time-budget=20000 --dump-dom \
  "http://127.0.0.1:8765/tools/pixel-snapshots.html?api=$API" 2>/dev/null | cat > "$OUT_HTML"   # note: never name the temp var TMP, Chrome reads it

# Extract and validate the JSON in <pre id="out">; writes it to stdout.
extract() {
  node -e '
    const fs = require("fs");
    const html = fs.readFileSync(process.argv[1], "utf8");
    const m = html.match(/<pre id="out">([\s\S]*?)<\/pre>/);
    if (!m) { console.error("FAIL: <pre id=out> missing from page output"); process.exit(1); }
    const text = m[1].replace(/&quot;/g, "\"").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
    let obj;
    try { obj = JSON.parse(text); } catch { console.error("FAIL: page did not produce JSON: " + text.slice(0, 200)); process.exit(1); }
    const n = Object.keys(obj).length;
    if (n !== Number(process.argv[2])) { console.error("FAIL: expected " + process.argv[2] + " keys, got " + n); process.exit(1); }
    process.stdout.write(JSON.stringify(obj, null, 1) + "\n");
  ' "$OUT_HTML" "$EXPECTED"
}

if [[ "$MODE" == baseline ]]; then
  extract > "$OUT_HTML.json" || { rm -f "$OUT_HTML.json"; exit 1; }
  mkdir -p test/fixtures && mv "$OUT_HTML.json" "$BASE"
  echo "BASELINE: wrote $EXPECTED hashes to $BASE"
  exit 0
fi

[[ -f "$BASE" ]] || { echo "FAIL: $BASE missing; run baseline first" >&2; exit 1; }
extract > "$OUT_HTML.json" || { rm -f "$OUT_HTML.json"; exit 1; }
node -e '
  const fs = require("fs");
  const a = JSON.parse(fs.readFileSync(process.argv[1], "utf8")), b = JSON.parse(fs.readFileSync(process.argv[2], "utf8"));
  const diff = Object.keys(a).filter((k) => a[k] !== b[k]);
  const missing = Object.keys(b).filter((k) => !(k in a));
  console.log("PIXELS: " + (Object.keys(a).length - diff.length) + " identical, " + (diff.length + missing.length) + " different");
  for (const k of [...diff, ...missing]) console.log("  " + k);
  process.exit(diff.length + missing.length ? 1 : 0);
' "$BASE" "$OUT_HTML.json"
rc=$?
rm -f "$OUT_HTML.json"
exit $rc
