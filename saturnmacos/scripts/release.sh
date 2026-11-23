#!/bin/bash
# Выпуск версии для тестеров: сборка, установщик, подпись обновления, лента appcast.xml и выкладка на сервер.
# Установленные Artifact увидят обновление при следующей проверке (при запуске, раз в час или «Проверить обновления…» в меню).
#
#   VERSION=0.3.0 NOTES="Вход кнопкой в письме" ./scripts/release.sh
#
# NOTES — что нового, Sparkle покажет это в окне обновления. UPLOAD=0 — собрать всё, но не выкладывать.
# Подпись берёт закрытый ключ Sparkle из Связки ключей этого Мака (см. scripts/build-app.sh).
set -euo pipefail
cd "$(dirname "$0")/.."

VERSION="${VERSION:-$(cat VERSION)}"
# Never ship unrelated uncommitted edits from a developer's checkout.
[ -z "$(git status --porcelain --untracked-files=normal -- Sources Resources scripts Package.swift Package.resolved VERSION)" ] || {
    echo "Release requires a clean macOS checkout." >&2; exit 1;
}
HOST="${DEPLOY_HOST:-deploy@139.100.236.186}"
export SATURN_SERVER="${SATURN_SERVER-https://139-100-236-186.sslip.io}"
export DOWNLOADS="${DOWNLOADS:-$SATURN_SERVER/download}"
SPARKLE=.build/artifacts/sparkle/Sparkle/bin
UPDATES=build/updates

VERSION="$VERSION" ./scripts/build-app.sh
# Noninteractive DMG creation also works on CI; no Finder/AppleScript session required.
mkdir -p build/release-image
rm -rf build/release-image/Artifact.app
ditto build/Artifact.app build/release-image/Artifact.app
ln -sfn /Applications build/release-image/Applications
rm -f build/Artifact.dmg
hdiutil create -quiet -volname "Artifact $VERSION" -srcfolder build/release-image -format UDZO build/Artifact.dmg
hdiutil verify -quiet build/Artifact.dmg
codesign --verify --deep --strict build/Artifact.app
BUILD=$(/usr/libexec/PlistBuddy -c "Print CFBundleVersion" build/Artifact.app/Contents/Info.plist)
NAME="Artifact-$VERSION-$BUILD"

# В ленте — три последние версии; файлы старых удаляет сам generate_appcast.
mkdir -p "$UPDATES"
# Preserve feed history and reject stale releases before touching the server.
curl --fail --silent --show-error "$DOWNLOADS/appcast.xml" -o build/previous-appcast.xml
cp build/previous-appcast.xml "$UPDATES/appcast.xml"
cp build/Artifact.dmg "$UPDATES/$NAME.dmg"
if [ -n "${NOTES:-}" ]; then
    NOTES="$NOTES" python3 - "$UPDATES/$NAME.html" <<'PYNOTES'
import html, os, pathlib, sys
pathlib.Path(sys.argv[1]).write_text('<ul>' + ''.join('<li>'+html.escape(line)+'</li>' for line in os.environ['NOTES'].splitlines()) + '</ul>')
PYNOTES
fi
KEY_ARGS=(--account ed25519)
[ -z "${SPARKLE_KEY_FILE:-}" ] || KEY_ARGS=(--ed-key-file "$SPARKLE_KEY_FILE")
"$SPARKLE/generate_appcast" "${KEY_ARGS[@]}" --download-url-prefix "$DOWNLOADS/" --embed-release-notes \
    --maximum-versions 3 --maximum-deltas 0 "$UPDATES"
SIGNATURE=$(python3 scripts/verify-update.py "$UPDATES/appcast.xml" build/Artifact.app "$UPDATES/$NAME.dmg" build/previous-appcast.xml)
"$SPARKLE/sign_update" "${KEY_ARGS[@]}" --verify "$UPDATES/$NAME.dmg" "$SIGNATURE"
echo "Лента: $(pwd)/$UPDATES/appcast.xml"

[ "${UPLOAD:-1}" = 1 ] || exit 0
# Сначала файлы, лента последней: иначе Artifact может увидеть версию, которой ещё нет на сервере.
# Saturn.dmg — для новых тестеров (ссылка из письма об одобрении).
# Saturn.dmg и ленту кладём во временные файлы и подменяем переименованием: никто не скачает их наполовину.
DL=/opt/saturn/downloads
scp "$UPDATES/$NAME.dmg" "$HOST:$DL/"
scp build/Artifact.dmg "$HOST:$DL/Saturn.dmg.part"
ssh "$HOST" "mv -f $DL/Saturn.dmg.part $DL/Saturn.dmg"
scp "$UPDATES/appcast.xml" "$HOST:$DL/appcast.xml.part"
ssh "$HOST" "mv -f $DL/appcast.xml.part $DL/appcast.xml"
curl --fail --silent --show-error "$DOWNLOADS/appcast.xml" -o build/published-appcast.xml
cmp "$UPDATES/appcast.xml" build/published-appcast.xml
curl --fail --silent --show-error "$DOWNLOADS/$NAME.dmg" -o build/published-update.dmg
cmp "$UPDATES/$NAME.dmg" build/published-update.dmg
echo "Выложено: Artifact $VERSION ($BUILD)"
