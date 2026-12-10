#!/usr/bin/env bash
# The macOS checks, run by CI on a GitHub macOS runner (a real Mac with a desktop session):
#   1. the unit tests, with the Quartz tracker against a real TextEdit window
#   2. the .dmg build for this Mac's architecture (unsigned: ad-hoc signed, not notarized)
#   3. the app from the .dmg: it starts with no Dock icon and no window, sees an open
#      window, keeps each overlay exactly on its display, and draws cats (screenshot)
# Written for macOS's own bash 3.2. Logs and screenshots go to $OUT.
set -euo pipefail
cd "$(dirname "$0")/.."
OUT="${OUT:-ci-out}"
mkdir -p "$OUT"
fail() { echo "FAIL: $*"; exit 1; }
case "$(uname -m)" in arm64) ARCH=arm64 ;; *) ARCH=x64 ;; esac

echo "== unit tests, with the Quartz tracker against real windows"
DP_MAC_TESTS=1 npm test

echo "== package ($ARCH)"
# electron-builder skips signing in pull request builds; ad-hoc signing uses no certificate or secret, so it is safe to force here.
CSC_IDENTITY_AUTO_DISCOVERY=false CSC_FOR_PULL_REQUEST=true npx electron-builder --mac dmg "--$ARCH" --publish never
ls -l dist/*.dmg

echo "== the app from the .dmg"
MNT="$(mktemp -d)"
hdiutil attach -nobrowse -readonly -mountpoint "$MNT" dist/*.dmg >/dev/null
mkdir -p "$HOME/Applications"
APP="$HOME/Applications/DesktopPet.app"
rm -rf "$APP"
cp -R "$MNT/DesktopPet.app" "$APP"
hdiutil detach "$MNT" >/dev/null
codesign --verify --deep --strict "$APP" || fail "the app's signature does not verify"
codesign -dv "$APP" 2>&1 | grep -E '^(Identifier|Signature|TeamIdentifier)=' || true
/usr/libexec/PlistBuddy -c 'Print :LSUIElement' "$APP/Contents/Info.plist" | grep -q true || fail "Info.plist lacks LSUIElement, so a Dock icon would show"
echo "minimum macOS: $(/usr/libexec/PlistBuddy -c 'Print :LSMinimumSystemVersion' "$APP/Contents/Info.plist")"

# Playful cats climb sooner, so one is likely on the TextEdit window for the screenshot.
CONF="$HOME/Library/Application Support/DesktopPet"
mkdir -p "$CONF"
echo '{ "activity": "playful" }' >"$CONF/settings.json"
echo cats >"$OUT/note.txt"
open -a TextEdit "$OUT/note.txt"
sleep 3
# Started the way Finder starts it (LaunchServices), with the debug output kept.
open --env DP_DEBUG=1 --stdout "$OUT/app.log" --stderr "$OUT/app.err" "$APP"
sleep 15
app=$(pgrep -x DesktopPet | head -1) || { cat "$OUT/app.err" "$OUT/app.log"; fail "the app did not start"; }
for _ in $(seq 75); do grep -q '/ledge' "$OUT/app.log" && break; sleep 1; done
grep -q '/ledge' "$OUT/app.log" && echo "a cat is on a window ledge" || echo "(no cat reached a window ledge this run)"
screencapture -x "$OUT/desktop.png" || echo "(no screenshot: screencapture was refused)"
kill -0 "$app" 2>/dev/null || { cat "$OUT/app.log"; fail "the app quit by itself"; }
grep -q '^\[track\] mac$' "$OUT/app.log" || fail "the Quartz tracker was not used"
grep -Eq '^\[world\] [1-9][0-9]* windows' "$OUT/app.log" || fail "the app never saw the open TextEdit window"
grep -q '^\[pets\] ' "$OUT/app.log" || fail "no cats in the brain"
if grep -q '^\[app\] window opened' "$OUT/app.log"; then fail "the app window opened at launch"; fi
# Opening the app again (as from Finder or Launchpad) brings up its window.
open "$APP"
for _ in $(seq 15); do grep -q '^\[app\] window opened' "$OUT/app.log" && break; sleep 1; done
grep -q '^\[app\] window opened' "$OUT/app.log" || fail "opening the app again did not bring up its window"
sleep 3
screencapture -x "$OUT/window.png" || true
kill -0 "$app" 2>/dev/null || { cat "$OUT/app.log"; fail "the app quit after being opened again"; }
kill "$app" 2>/dev/null || true
sleep 2
pkill -x TextEdit || true
# Each overlay must sit exactly on its display (macOS likes to push windows out of the menu bar).
grep '^\[overlay\] ' "$OUT/app.log" || fail "no overlay was shown"
grep '^\[overlay\] ' "$OUT/app.log" | while read -r _ _ d _ w; do
  [ "$d" = "$w" ] || fail "an overlay moved off its display: $d vs $w"
done
echo "all macOS checks passed"
