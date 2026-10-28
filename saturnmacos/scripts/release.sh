#!/bin/bash
# Выпуск версии для тестеров: сборка, установщик, подпись обновления, лента appcast.xml и выкладка на сервер.
# Установленные Saturn увидят обновление при следующей проверке (раз в день или «Проверить обновления…» в меню).
#
#   VERSION=0.3.0 NOTES="Вход кнопкой в письме" ./scripts/release.sh
#
# NOTES — что нового, Sparkle покажет это в окне обновления. UPLOAD=0 — собрать всё, но не выкладывать.
# Подпись берёт закрытый ключ Sparkle из Связки ключей этого Мака (см. scripts/build-app.sh).
set -euo pipefail
cd "$(dirname "$0")/.."

: "${VERSION:?Укажите версию: VERSION=0.3.0 ./scripts/release.sh}"
HOST="${DEPLOY_HOST:-deploy@139.100.236.186}"
export SATURN_SERVER="${SATURN_SERVER-https://139-100-236-186.sslip.io}"
export DOWNLOADS="${DOWNLOADS:-$SATURN_SERVER/download}"
SPARKLE=.build/artifacts/sparkle/Sparkle/bin
UPDATES=build/updates

VERSION="$VERSION" ./scripts/build-app.sh
./scripts/build-dmg.sh
BUILD=$(/usr/libexec/PlistBuddy -c "Print CFBundleVersion" build/Saturn.app/Contents/Info.plist)
NAME="Saturn-$VERSION-$BUILD"

# В ленте — три последние версии; файлы старых удаляет сам generate_appcast.
mkdir -p "$UPDATES"
cp build/Saturn.dmg "$UPDATES/$NAME.dmg"
if [ -n "${NOTES:-}" ]; then
    printf '<ul>\n%s\n</ul>\n' "$(printf '%s\n' "$NOTES" | sed 's/^/<li>/; s/$/<\/li>/')" > "$UPDATES/$NAME.html"
fi
"$SPARKLE/generate_appcast" --download-url-prefix "$DOWNLOADS/" --embed-release-notes \
    --maximum-versions 3 --maximum-deltas 0 --auto-prune-update-files "$UPDATES"
echo "Лента: $(pwd)/$UPDATES/appcast.xml"

[ "${UPLOAD:-1}" = 1 ] || exit 0
# Сначала файлы, лента последней: иначе Saturn может увидеть версию, которой ещё нет на сервере.
# Saturn.dmg — для новых тестеров (ссылка из письма об одобрении).
# Saturn.dmg и ленту кладём во временные файлы и подменяем переименованием: никто не скачает их наполовину.
DL=/opt/saturn/downloads
scp "$UPDATES/$NAME.dmg" "$HOST:$DL/"
scp build/Saturn.dmg "$HOST:$DL/Saturn.dmg.part"
ssh "$HOST" "mv -f $DL/Saturn.dmg.part $DL/Saturn.dmg"
scp "$UPDATES/appcast.xml" "$HOST:$DL/appcast.xml.part"
ssh "$HOST" "mv -f $DL/appcast.xml.part $DL/appcast.xml"
echo "Выложено: Saturn $VERSION ($BUILD)"
