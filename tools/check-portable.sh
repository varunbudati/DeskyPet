#!/usr/bin/env bash
# Checks the portable Windows zip: tools/check-portable.sh dist/DesktopPet-Portable-<version>.zip
# Needs DesktopPet.exe, resources/app.asar and the unpacked koffi, no
# uninstaller, and a size under 500 MB (MAX_ASSET_BYTES). It does not launch
# the app. Lists the zip with Windows' System32 tar.exe (bsdtar).
set -euo pipefail
zip="${1:-}"
fail() { echo "check-portable: FAIL $*"; exit 1; }
[ -n "$zip" ] || fail "usage: check-portable.sh <zip>"
[ -f "$zip" ] || fail "$zip is not a file"
# Git Bash's own tar (GNU) cannot read a zip; Windows' bsdtar can.
TAR="${SYSTEMROOT:-C:/Windows}/System32/tar.exe"
[ -x "$TAR" ] || fail "Windows' tar.exe is missing at $TAR"
list="$("$TAR" -tf "$zip")" || fail "cannot list $zip"
list="$(printf '%s\n' "$list" | sed 's|^\./||')"
has() { printf '%s\n' "$list" | grep -qxF "$1"; }
has "DesktopPet.exe" || fail "DesktopPet.exe is missing"
has "resources/app.asar" || fail "resources/app.asar is missing"
printf '%s\n' "$list" | grep -qF "resources/app.asar.unpacked/node_modules/koffi/" || fail "resources/app.asar.unpacked/node_modules/koffi/ is missing"
if printf '%s\n' "$list" | grep -qiE '(^|/)Uninstall[^/]*\.exe$'; then fail "the zip holds an Uninstall*.exe"; fi
bytes="$(wc -c <"$zip" | tr -d ' ')"
[ "$bytes" -lt $((500 * 1024 * 1024)) ] || fail "$bytes bytes is not under 500 MB"
echo "check-portable: ok ($bytes bytes)"
