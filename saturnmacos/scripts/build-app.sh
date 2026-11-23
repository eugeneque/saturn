#!/bin/bash
# Собирает Artifact.app в ./build (release, иконка рисуется самим приложением).
set -euo pipefail
cd "$(dirname "$0")/.."

BUNDLE_MODELS="${BUNDLE_MODELS:-0}" ./scripts/vendor-llm.sh
swift build -c release

APP=build/Artifact.app
rm -rf build/Dreams.app
rm -rf "$APP"
mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources"
BIN="$(swift build -c release --show-bin-path)/Saturn"
cp "$BIN" "$APP/Contents/MacOS/Saturn"
# Автообновление (Sparkle, см. Updater.swift).
mkdir -p "$APP/Contents/Frameworks"
ditto "$(dirname "$BIN")/Sparkle.framework" "$APP/Contents/Frameworks/Sparkle.framework"
# Мост к «Сейчас играет» (грузится в /usr/bin/perl, см. MusicHub.swift).
cp "$(dirname "$BIN")/libMusicBridge.dylib" "$APP/Contents/Resources/libMusicBridge.dylib"

# Программы для локальных моделей (см. scripts/vendor-llm.sh) — рядом с бинарником.
# Сами модели (~3 ГБ) в сборку не входят: Artifact скачивает их в Настройках → «Автоматизация и ИИ».
# BUNDLE_MODELS=1 кладёт их внутрь (для разработки без загрузки) — тогда остаётся только активировать.
cp vendor/whisper.cpp/build/bin/whisper-cli "$APP/Contents/MacOS/whisper-cli"
cp vendor/llama.cpp/build/bin/llama-server "$APP/Contents/MacOS/llama-server"
# Разделение голосов: программа ищет onnxruntime рядом с собой (@loader_path).
cp vendor/sherpa/bin/sherpa-onnx-offline-speaker-diarization "$APP/Contents/MacOS/sherpa-onnx-offline-speaker-diarization"
cp vendor/sherpa/lib/libonnxruntime.dylib "$APP/Contents/MacOS/libonnxruntime.dylib"
if [ "${BUNDLE_MODELS:-0}" = 1 ]; then
    mkdir -p "$APP/Contents/Resources/models"
    cp vendor/models/*.gguf vendor/models/*.bin "$APP/Contents/Resources/models/"
fi

# Блочный редактор (Editor.js, без сети) — открывается в WKWebView.
cp -R Resources/editor "$APP/Contents/Resources/editor"
# Логотипы коннекторов (открытые наборы: gilbarbara/logos, Simple Icons, Iconify).
cp -R Resources/connectors "$APP/Contents/Resources/connectors"
# Approved soft-volume companion artwork, shared by both notch sizes.
cp -R Resources/Companions "$APP/Contents/Resources/Companions"

# Иконка: 1024 PNG от приложения → набор размеров → .icns.
ICONSET="$(mktemp -d)/Artifact.iconset"
mkdir -p "$ICONSET"
"$BIN" --icon "$ICONSET/icon_512x512@2x.png"
for s in 16 32 128 256 512; do
    sips -z $s $s "$ICONSET/icon_512x512@2x.png" --out "$ICONSET/icon_${s}x${s}.png" >/dev/null
    sips -z $((s * 2)) $((s * 2)) "$ICONSET/icon_512x512@2x.png" --out "$ICONSET/icon_${s}x${s}@2x.png" >/dev/null
done
iconutil -c icns "$ICONSET" -o "$APP/Contents/Resources/Artifact.icns"

# Сервер аккаунтов и его публичный ключ подписи (GET /v1/license/public-key) — по умолчанию боевые (см. README в корне).
# Свой сервер: SATURN_SERVER=http://localhost:8787 SATURN_LICENSE_KEY= ./scripts/build-app.sh — ключ возьмётся при входе.
SATURN_SERVER="${SATURN_SERVER-https://139-100-236-186.sslip.io}"
SATURN_LICENSE_KEY="${SATURN_LICENSE_KEY-rXrqOo75JXc3987MH/5VAz72dbhSAxvlfJGfbNkWdg8=}"
# Обновления: лента версий на том же сервере и публичный ключ, которым Sparkle проверяет подпись обновления.
# Закрытый ключ — в Связке ключей Мака, где выпускают версии (scripts/release.sh). Потеряете его — тестерам
# придётся скачать Artifact заново вручную.
# DOWNLOADS — откуда раздаются установщики и лента (для проверки обновлений можно указать локальный сервер).
DOWNLOADS="${DOWNLOADS:-$SATURN_SERVER/download}"
SPARKLE_FEED="$DOWNLOADS/appcast.xml"
SPARKLE_KEY="${SPARKLE_KEY-SDCPnOBB53G7RSIWPj7mM2mluMPLNjiNnAElZZJM5k0=}"
# Номер сборки только растёт: по нему Sparkle понимает, что версия новее. Видимая версия — VERSION.
VERSION="${VERSION:-$(cat VERSION)}"
BUILD="${BUILD:-$(date -u +%Y%m%d%H%M%S)}"
SOURCE_REVISION="${SOURCE_REVISION:-$(git rev-parse HEAD)}"

cat > "$APP/Contents/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
    <key>CFBundleName</key><string>Artifact</string>
    <key>CFBundleDisplayName</key><string>Artifact</string>
    <key>CFBundleIdentifier</key><string>local.saturn.app</string>
    <key>CFBundleExecutable</key><string>Saturn</string>
    <key>CFBundleIconFile</key><string>Artifact</string>
    <key>CFBundlePackageType</key><string>APPL</string>
    <key>CFBundleShortVersionString</key><string>$VERSION</string>
    <key>CFBundleVersion</key><string>$BUILD</string>
    <key>LSMinimumSystemVersion</key><string>14.0</string>
    <key>LSUIElement</key><true/>
    <key>SaturnServer</key><string>$SATURN_SERVER</string>
    <key>SaturnLicenseKey</key><string>$SATURN_LICENSE_KEY</string>
    <key>SUFeedURL</key><string>$SPARKLE_FEED</string>
    <key>SUPublicEDKey</key><string>$SPARKLE_KEY</string>
    <key>SUEnableAutomaticChecks</key><true/>
    <key>SUAutomaticallyUpdate</key><true/>
    <key>SUScheduledCheckInterval</key><integer>3600</integer>
    <key>SaturnSourceRevision</key><string>$SOURCE_REVISION</string>
    <key>CFBundleURLTypes</key>
    <array>
        <dict>
            <key>CFBundleURLName</key><string>local.saturn.app</string>
            <key>CFBundleURLSchemes</key><array><string>saturn</string></array>
        </dict>
    </array>
    <key>NSLocationUsageDescription</key><string>Artifact показывает погоду там, где вы находитесь.</string>
    <key>NSLocationWhenInUseUsageDescription</key><string>Artifact показывает погоду там, где вы находитесь.</string>
    <key>NSMicrophoneUsageDescription</key><string>Artifact записывает ваш голос на встречах, которые вы попросили записать.</string>
    <key>NSAudioCaptureUsageDescription</key><string>Artifact записывает собеседников на встречах, которые вы попросили записать.</string>
    <key>NSSpeechRecognitionUsageDescription</key><string>Artifact расшифровывает записанные встречи прямо на устройстве.</string>
    <key>NSAppleEventsUsageDescription</key><string>Artifact смотрит адреса вкладок, чтобы узнать звонок в Телемосте, Zoom или Element в браузере.</string>
    <key>NSHighResolutionCapable</key><true/>
</dict>
</plist>
PLIST

# Подпись постоянным сертификатом (Apple Development): тогда связка ключей и разрешения macOS
# узнают Artifact после пересборки. Ad-hoc подпись меняется с каждой сборкой — и macOS каждый раз
# заново спрашивает пароль. Свой сертификат можно задать через SIGN_ID.
SIGN_ID="${SIGN_ID:-$(security find-identity -v -p codesigning | awk '/Apple Development/ {print $2; exit}')}"
if [ -z "$SIGN_ID" ]; then
    echo "Нет сертификата Apple Development — подписываю ad-hoc (macOS будет переспрашивать доступ)." >&2
    SIGN_ID=-
fi
codesign --force --sign "$SIGN_ID" "$APP/Contents/MacOS/libonnxruntime.dylib"
codesign --force --sign "$SIGN_ID" "$APP/Contents/MacOS/whisper-cli" "$APP/Contents/MacOS/llama-server" \
    "$APP/Contents/MacOS/sherpa-onnx-offline-speaker-diarization"
# Sparkle — изнутри наружу: помощники, потом сам фреймворк (так советует его документация).
SPK="$APP/Contents/Frameworks/Sparkle.framework/Versions/B"
codesign --force --sign "$SIGN_ID" -o runtime "$SPK/XPCServices/Installer.xpc" "$SPK/XPCServices/Downloader.xpc" "$SPK/Autoupdate" "$SPK/Updater.app"
codesign --force --sign "$SIGN_ID" -o runtime "$APP/Contents/Frameworks/Sparkle.framework"
codesign --force --sign "$SIGN_ID" "$APP"
echo "Готово: $(pwd)/$APP"
