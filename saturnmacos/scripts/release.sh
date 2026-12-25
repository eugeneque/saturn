#!/bin/bash
# Выпуск версии для тестеров: сборка, установщик, подпись обновления, лента appcast.xml и выкладка на сервер.
# Установленные Artifact увидят обновление при следующей проверке (при запуске, раз в час или «Проверить обновления…» в меню).
#
#   SATURN_SERVER=https://домен VERSION=0.3.0 NOTES="Что нового" ./scripts/release.sh
#
# SATURN_SERVER — адрес сервера: он вшивается в приложение, оттуда же берётся ключ подписи токенов и туда уходит выпуск.
# NOTES — что нового, Sparkle покажет это в окне обновления. UPLOAD=0 — собрать всё, но не выкладывать.
# Подпись берёт закрытый ключ Sparkle из Связки ключей этого Мака (см. scripts/build-app.sh).
set -euo pipefail
cd "$(dirname "$0")/.."

VERSION="${VERSION:-$(cat VERSION)}"
# Never ship unrelated uncommitted edits from a developer's checkout.
[ -z "$(git status --porcelain --untracked-files=normal -- Sources Resources scripts Package.swift Package.resolved VERSION)" ] || {
    echo "Release requires a clean macOS checkout." >&2; exit 1;
}
[[ "${SATURN_SERVER:-}" =~ ^https://[^/]+$ ]] || {
    echo "SATURN_SERVER: нужен адрес сервера вида https://домен, без «/» на конце." >&2; exit 1;
}
export SATURN_SERVER
HOST="${DEPLOY_HOST:-deploy@${SATURN_SERVER#https://}}"
export DOWNLOADS="${DOWNLOADS:-$SATURN_SERVER/download}"
# Ключ подписи у каждого сервера свой: с чужим ключом приложение не примет токен и не пустит после входа.
if [ -z "${SATURN_LICENSE_KEY:-}" ]; then
    SATURN_LICENSE_KEY=$(curl --fail --silent --show-error "$SATURN_SERVER/v1/license/public-key" \
        | python3 -c 'import base64, json, sys; k = json.load(sys.stdin)["key"]; assert len(base64.b64decode(k, validate=True)) == 32; print(k)')
fi
export SATURN_LICENSE_KEY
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
# 404 — на сервере ещё не было выпусков: начинаем ленту заново. Любая другая ошибка останавливает выпуск.
rm -f build/previous-appcast.xml "$UPDATES/appcast.xml"
STATUS=$(curl --silent --show-error --write-out '%{http_code}' "$DOWNLOADS/appcast.xml" -o build/previous-appcast.xml)
case "$STATUS" in
    200) cp build/previous-appcast.xml "$UPDATES/appcast.xml" ;;
    404) rm -f build/previous-appcast.xml ;;
    *) echo "Лента обновлений: сервер ответил $STATUS" >&2; exit 1 ;;
esac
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
# Saturn.dmg — для новых тестеров (кнопка на странице скачивания).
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
