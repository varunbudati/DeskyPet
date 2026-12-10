#!/usr/bin/env bash
# The Linux checks, run by CI on ubuntu-24.04 on a virtual X display:
#   1. the unit tests, with the X11 tracker against a real X server and window manager
#   2. the AppImage and .deb build
#   3. the installed .deb: it starts, sees an open window, draws cats (before/after
#      screenshots), and writes its start-at-login entry; with no compositor it hides the cats
#   4. the AppImage starts
#   5. Download and install: a copied AppImage updates itself to a 9.9.9 build from a local feed
# Needs xvfb openbox xterm xdotool x11-utils x11-xserver-utils xcompmgr imagemagick
# desktop-file-utils gdb, and sudo to install the .deb. Logs and screenshots go to $OUT.
set -euo pipefail
cd "$(dirname "$0")/.."
OUT="${OUT:-ci-out}"
mkdir -p "$OUT"
export DISPLAY=:99
W=1600 H=900
pids=()
cleanup() { for p in "${pids[@]}"; do kill "$p" 2>/dev/null || true; done; }
trap cleanup EXIT
fail() { echo "FAIL: $*"; exit 1; }

Xvfb :99 -screen 0 ${W}x${H}x24 -nolisten tcp >"$OUT/xvfb.log" 2>&1 & pids+=($!)
for _ in $(seq 50); do xdpyinfo >/dev/null 2>&1 && break; sleep 0.1; done
xsetroot -solid '#336699'
openbox >"$OUT/openbox.log" 2>&1 & pids+=($!)
sleep 1

echo "== unit tests, with the X11 tracker against Xvfb and openbox"
DP_X11_TESTS=1 npm test

echo "== packages"
npx electron-builder --linux AppImage deb --publish never
ls -l dist/*.AppImage dist/*.deb

# Starts the app, waits, checks it is still running, stops it. Output in $OUT/<name>.log.
run_app() {
  local name=$1 secs=$2; shift 2
  DP_DEBUG=1 "$@" >"$OUT/$name.log" 2>&1 &
  local app=$!
  sleep "$secs"
  if ! kill -0 "$app" 2>/dev/null; then
    cat "$OUT/$name.log"
    echo "-- the same run under gdb, for a backtrace"
    DP_DEBUG=1 timeout 120 gdb -q -batch -ex run -ex bt -ex 'info sharedlibrary' --args "$@" >"$OUT/$name.gdb.log" 2>&1 || true
    grep -E '^#[0-9]+|signal|SIG' "$OUT/$name.gdb.log" | head -40
    fail "$name quit by itself"
  fi
  [[ -n "${SHOT:-}" ]] && import -window root "$OUT/$SHOT"
  pkill -P "$app" 2>/dev/null || true   # an AppImage's launcher runs the app as its child
  kill "$app"; wait "$app" 2>/dev/null || true
  sleep 1
}

echo "== the installed .deb"
sudo apt-get install -y -q ./dist/desktoppet_*.deb >"$OUT/apt.log"
# The X11 tracker inside the packaged app's own Node (no Chromium): koffi and libxcb from the package.
ELECTRON_RUN_AS_NODE=1 /opt/DesktopPet/desktoppet -e "
  const t = require('/opt/DesktopPet/resources/app.asar/src/main/track/x11.js');
  console.log('packaged tracker:', t.connect(), t.listWindows(0).length, 'windows, compositing', t.compositing());
"
# The add-a-cat kit as the app builds it (catdef.mjs from inside app.asar), then the kit's validator on a starter cat.
KIT="$(mktemp -d)"
ELECTRON_RUN_AS_NODE=1 /opt/DesktopPet/desktoppet -e "
  const { ensureKit } = require('/opt/DesktopPet/resources/app.asar/src/main/cats.js');
  const r = ensureKit('$KIT', '/opt/DesktopPet/resources/app.asar', '/opt/DesktopPet/resources/kit');
  if (r.errors.length) { console.log('kit errors:', r.errors); process.exit(1); }
"
ls "$KIT"
CAT="$(mktemp -d)/molly-copy"   # a starter id is refused, so check a copy
cp -r assets/cats/molly "$CAT"
node "$KIT/validate_cat.mjs" "$CAT"
CONF="$HOME/.config/DesktopPet"
mkdir -p "$CONF"
echo '{ "startWithWindows": true }' >"$CONF/settings.json"
xterm -T dp-e2e -geometry 70x12+120+120 -e sleep 900 & pids+=($!)
xcompmgr >"$OUT/xcompmgr.log" 2>&1 & cm=$!; pids+=($cm)
sleep 2
import -window root "$OUT/before.png"
SHOT=desktop.png run_app deb 25 /opt/DesktopPet/desktoppet
grep -q '^\[track\] x11$' "$OUT/deb.log" || fail "the X11 tracker was not used"
grep -Eq '^\[world\] [1-9][0-9]* windows' "$OUT/deb.log" || fail "the app never saw the open xterm"
grep -q '^\[pets\] ' "$OUT/deb.log" || fail "no cats in the brain"
grep -q 'cats hidden' "$OUT/deb.log" && fail "cats hidden though a compositor runs"
# The cats change the screen a little; an opaque overlay would change all of it.
changed=$(compare -metric AE -fuzz 5% "$OUT/before.png" "$OUT/desktop.png" null: 2>&1 || true)
echo "pixels changed with the app running: $changed of $((W * H))"
(( ${changed%%.*} > 500 )) || fail "nothing drawn"
(( ${changed%%.*} < W * H / 4 )) || fail "too much of the screen changed: an opaque overlay?"
ENTRY="$HOME/.config/autostart/desktoppet.desktop"
[[ -f "$ENTRY" ]] || fail "no start-at-login entry"
cp "$ENTRY" "$OUT/"
grep -qx 'Exec=/opt/DesktopPet/desktoppet' "$ENTRY" || fail "start-at-login runs: $(grep ^Exec= "$ENTRY")"
desktop-file-validate "$ENTRY"

echo "== no compositor"
kill "$cm"; sleep 1
run_app nocompositor 12 /opt/DesktopPet/desktoppet
grep -q '^\[compositor\] none: cats hidden$' "$OUT/nocompositor.log" || fail "cats not hidden without a compositor"

echo "== the AppImage"
xcompmgr >>"$OUT/xcompmgr.log" 2>&1 & pids+=($!)
chmod +x dist/*.AppImage
run_app appimage 20 "$(ls dist/*.AppImage)" --appimage-extract-and-run
grep -q '^\[track\] x11$' "$OUT/appimage.log" || fail "the AppImage did not start"

echo "== Download and install: the AppImage updates itself"
pkill -f desktoppet 2>/dev/null || true; sleep 2   # nothing left from the runs above may hold the single-instance lock
npx electron-builder --linux AppImage --publish never -c.extraMetadata.version=9.9.9 -c.directories.output=dist-next >"$OUT/build-next.log" 2>&1
NEXT="$(ls dist-next/*.AppImage)"
PORT=8777
FEED="$(mktemp -d)"
mkdir -p "$FEED/download/v9.9.9"
cp "$NEXT" "$FEED/download/v9.9.9/"
node tools/update-feed.mjs "$FEED" "http://127.0.0.1:$PORT" 9.9.9
python3 -m http.server "$PORT" --bind 127.0.0.1 --directory "$FEED" >"$OUT/feed.log" 2>&1 & pids+=($!)
mkdir -p "$HOME/apps"
cp "$(ls dist/*.AppImage)" "$HOME/apps/DesktopPet.AppImage"
chmod +x "$HOME/apps/DesktopPet.AppImage"
export APPIMAGE_EXTRACT_AND_RUN=1   # no FUSE needed, here and in the copy the update starts
DP_DEBUG=1 DP_UPDATE_FEED="http://127.0.0.1:$PORT" "$HOME/apps/DesktopPet.AppImage" --remote-debugging-port=9223 >"$OUT/update.log" 2>&1 &
old=$!
sleep 15
"$HOME/apps/DesktopPet.AppImage" >/dev/null 2>&1 || true   # a second launch opens the running app's window
node tools/update-e2e.mjs 9223 9.9.9 || { cat "$OUT/update.log"; fail "Download and install did not start installing"; }
for _ in $(seq 60); do kill -0 "$old" 2>/dev/null || break; sleep 1; done
kill -0 "$old" 2>/dev/null && fail "the old app did not quit"
[ "$(sha256sum <"$HOME/apps/DesktopPet.AppImage")" = "$(sha256sum <"$NEXT")" ] || fail "the AppImage was not replaced by the update"
for _ in $(seq 30); do pgrep -f desktoppet >/dev/null && break; sleep 1; done
pgrep -af desktoppet | head -3
pgrep -f desktoppet >/dev/null || fail "the updated app did not start"
pkill -f desktoppet || true
echo "all Linux checks passed"
