#!/usr/bin/env bash
# The Windows update check, run by CI on windows-latest in Git Bash: the app,
# installed by its installer, updates itself through Download and install to
# a 9.9.9 build served from a local feed, and starts again on the new version.
# Logs go to $OUT.
set -euo pipefail
cd "$(dirname "$0")/.."
OUT="${OUT:-ci-out}"
mkdir -p "$OUT"
fail() { echo "FAIL: $*"; exit 1; }

echo "== installers: this version and a 9.9.9 build"
npx electron-builder --win nsis --publish never >"$OUT/build.log" 2>&1
npx electron-builder --win nsis --publish never -c.extraMetadata.version=9.9.9 -c.directories.output=dist-next >"$OUT/build-next.log" 2>&1
OLD="$(ls dist/DesktopPet-Setup-*.exe)"
NEXT="$(ls dist-next/DesktopPet-Setup-9.9.9.exe)"

echo "== install $OLD"
"$OLD" //S
EXE="$LOCALAPPDATA/Programs/desktop-pet/DesktopPet.exe"
# The exe's version, as x.y.z (Windows reports 9.9.9.0); empty while the installer is replacing it.
version() { powershell -NoProfile -Command "(Get-Item -LiteralPath \"$EXE\" -ErrorAction SilentlyContinue).VersionInfo.ProductVersion" 2>/dev/null | tr -d '\r' | sed 's/\.0$//'; }
running() { tasklist //FI "IMAGENAME eq DesktopPet.exe" //NH | grep -c DesktopPet.exe || true; }
for _ in $(seq 60); do [ -f "$EXE" ] && break; sleep 1; done
[ -f "$EXE" ] || fail "the installer did not install"
echo "installed version: $(version)"
[ -f "$LOCALAPPDATA/Programs/desktop-pet/Uninstall DesktopPet.exe" ] || fail "no Uninstall DesktopPet.exe beside the installed app (installKind relies on it)"

echo "== Download and install"
PORT=8777
FEED="$(mktemp -d)"
mkdir -p "$FEED/download/v9.9.9"
cp "$NEXT" "$FEED/download/v9.9.9/"
node tools/update-feed.mjs "$FEED" "http://127.0.0.1:$PORT" 9.9.9
python -m http.server "$PORT" --bind 127.0.0.1 --directory "$FEED" >"$OUT/feed.log" 2>&1 &
feed=$!
DP_DEBUG=1 DP_UPDATE_FEED="http://127.0.0.1:$PORT" "$EXE" --remote-debugging-port=9223 >"$OUT/update.log" 2>&1 &
sleep 15
"$EXE" >/dev/null 2>&1 &   # a second launch opens the running app's window
node tools/update-e2e.mjs 9223 9.9.9 || { cat "$OUT/update.log"; kill "$feed"; fail "Download and install did not start installing"; }
# The installer runs silently, replaces the app and starts it again.
v=""
for _ in $(seq 90); do v="$(version)"; [ "$v" = "9.9.9" ] && break; sleep 2; done
echo "installed version after the update: $v"
[ "$v" = "9.9.9" ] || fail "the installed app is still $v"
for _ in $(seq 60); do [ "$(running)" -gt 0 ] && break; sleep 1; done
[ "$(running)" -gt 0 ] || fail "the updated app did not start"
taskkill //F //IM DesktopPet.exe >/dev/null 2>&1 || true
kill "$feed" 2>/dev/null || true

echo "== portable zip"
npx electron-builder --win zip --publish never >"$OUT/build-zip.log" 2>&1 || { tail -n 40 "$OUT/build-zip.log"; fail "the zip build failed"; }
bash tools/check-portable.sh dist/DesktopPet-Portable-*.zip
PORT2=8778
node tools/update-feed.mjs "$FEED" "http://127.0.0.1:$PORT2" 9.9.9   # the download links must name the port the portable copy reads, or its prefix check rejects every file and the "no install button" check below could never fail
ZIPDIR="$(mktemp -d)/Desktop Pet Portable"
mkdir -p "$ZIPDIR"
ZIP="$(ls dist/DesktopPet-Portable-*.zip)"
powershell -NoProfile -Command "Expand-Archive -LiteralPath '$(cygpath -w "$ZIP")' -DestinationPath '$(cygpath -w "$ZIPDIR")'"
[ -f "$ZIPDIR/DesktopPet.exe" ] || fail "the zip did not extract a DesktopPet.exe"
DP_DEBUG=1 DP_UPDATE_FEED="http://127.0.0.1:$PORT2" "$ZIPDIR/DesktopPet.exe" --remote-debugging-port=9224 >"$OUT/portable.log" 2>&1 &
python -m http.server "$PORT2" --bind 127.0.0.1 --directory "$FEED" >"$OUT/feed2.log" 2>&1 &
feed=$!
sleep 15
"$ZIPDIR/DesktopPet.exe" >/dev/null 2>&1 &   # as in the install section: a second launch opens the running app's window (the settings folder is shared with the installed copy, so this is not a first run)
node tools/update-e2e.mjs 9224 9.9.9 --portable || { cat "$OUT/portable.log"; kill "$feed"; fail "the portable copy offers the installer"; }
taskkill //F //IM DesktopPet.exe >/dev/null 2>&1 || true
kill "$feed" 2>/dev/null || true
echo "all Windows update checks passed"
