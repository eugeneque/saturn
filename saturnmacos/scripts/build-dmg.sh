#!/bin/bash
# Собирает установщик build/Artifact.dmg: окно с фоном, иконка Artifact слева,
# ярлык «Программы» справа — перетащить одно на другое. Нужен уже собранный build/Artifact.app
# (scripts/build-app.sh). Вид окна настраивает сам Finder через AppleScript: .DS_Store,
# записанный сторонними утилитами (dmgbuild), новые macOS читают без фона.
set -euo pipefail
cd "$(dirname "$0")/.."

APP=build/Artifact.app
[ -d "$APP" ] || { echo "Нет $APP — сначала scripts/build-app.sh" >&2; exit 1; }
VERSION=$(/usr/libexec/PlistBuddy -c "Print CFBundleShortVersionString" "$APP/Contents/Info.plist")
VOL="Artifact $VERSION"
MNT="/Volumes/$VOL"
WORK=build/dmg
OUT=build/Artifact.dmg

[ -d "$MNT" ] && hdiutil detach "$MNT" -quiet
rm -rf "$WORK" "$OUT" && mkdir -p "$WORK"

# Фон: 1x + 2x в одном TIFF, чтобы на Retina был чётким.
python3 scripts/gen-dmg-background.py "$WORK"
tiffutil -cathidpicheck "$WORK/background.png" "$WORK/background@2x.png" -out "$WORK/background.tiff" 2>/dev/null

# Пустой записываемый том: приложение + запас.
SIZE_MB=$(( $(du -sm "$APP" | cut -f1) * 110 / 100 + 50 ))
hdiutil create -quiet -size "${SIZE_MB}m" -fs HFS+ -volname "$VOL" -type UDIF "$WORK/rw.dmg"
hdiutil attach "$WORK/rw.dmg" -quiet -nobrowse -noautoopen -mountpoint "$MNT"
trap '[ -d "$MNT" ] && hdiutil detach "$MNT" -quiet -force' EXIT

ditto "$APP" "$MNT/Artifact.app"
ln -s /Applications "$MNT/Applications"
mkdir "$MNT/.background"
cp "$WORK/background.tiff" "$MNT/.background/background.tiff"
cp "$APP/Contents/Resources/Artifact.icns" "$MNT/.VolumeIcon.icns"
SetFile -a C "$MNT"

# Координаты иконок совпадают с scripts/gen-dmg-background.py (центры иконок).
# Окно 660×400 по содержимому + 28 точек на заголовок.
osascript <<EOF
tell application "Finder"
    tell disk "$VOL"
        open
        set current view of container window to icon view
        set toolbar visible of container window to false
        set statusbar visible of container window to false
        set bounds of container window to {200, 120, 860, 548}
        set opts to icon view options of container window
        set arrangement of opts to not arranged
        set icon size of opts to 128
        set text size of opts to 13
        set background picture of opts to file ".background:background.tiff"
        set position of item "Artifact.app" of container window to {170, 215}
        set position of item "Applications" of container window to {490, 215}
        close
        open
        update without registering applications
        delay 2
        close
    end tell
end tell
EOF

sync
hdiutil detach "$MNT" -quiet
trap - EXIT
hdiutil convert -quiet "$WORK/rw.dmg" -format UDZO -imagekey zlib-level=9 -o "$OUT"
rm -f "$WORK/rw.dmg"
hdiutil verify -quiet "$OUT"

SIGN_ID="${SIGN_ID:-$(security find-identity -v -p codesigning | awk '/Apple Development/ {print $2; exit}')}"
[ -n "$SIGN_ID" ] && codesign --force --sign "$SIGN_ID" "$OUT"
echo "Готово: $(pwd)/$OUT"
