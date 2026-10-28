#!/bin/bash
# Собирает Saturn.app в ./build (release, иконка рисуется самим приложением).
set -euo pipefail
cd "$(dirname "$0")/.."

./scripts/vendor-llm.sh
swift build -c release

APP=build/Saturn.app
rm -rf build/Dreams.app
rm -rf "$APP"
mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources"
BIN="$(swift build -c release --show-bin-path)/Saturn"
cp "$BIN" "$APP/Contents/MacOS/Saturn"
# Мост к «Сейчас играет» (грузится в /usr/bin/perl, см. MusicHub.swift).
cp "$(dirname "$BIN")/libMusicBridge.dylib" "$APP/Contents/Resources/libMusicBridge.dylib"

# Локальные модели для встреч (см. scripts/vendor-llm.sh): программы — рядом с бинарником, модели — в ресурсах.
cp vendor/whisper.cpp/build/bin/whisper-cli "$APP/Contents/MacOS/whisper-cli"
cp vendor/llama.cpp/build/bin/llama-server "$APP/Contents/MacOS/llama-server"
mkdir -p "$APP/Contents/Resources/models"
cp vendor/models/*.gguf vendor/models/*.bin "$APP/Contents/Resources/models/"

# Блочный редактор (Editor.js, без сети) — открывается в WKWebView.
cp -R Resources/editor "$APP/Contents/Resources/editor"
# Логотипы коннекторов (открытые наборы: gilbarbara/logos, Simple Icons, Iconify).
cp -R Resources/connectors "$APP/Contents/Resources/connectors"

# Иконка: 1024 PNG от приложения → набор размеров → .icns.
ICONSET="$(mktemp -d)/Saturn.iconset"
mkdir -p "$ICONSET"
"$BIN" --icon "$ICONSET/icon_512x512@2x.png"
for s in 16 32 128 256 512; do
    sips -z $s $s "$ICONSET/icon_512x512@2x.png" --out "$ICONSET/icon_${s}x${s}.png" >/dev/null
    sips -z $((s * 2)) $((s * 2)) "$ICONSET/icon_512x512@2x.png" --out "$ICONSET/icon_${s}x${s}@2x.png" >/dev/null
done
iconutil -c icns "$ICONSET" -o "$APP/Contents/Resources/Saturn.icns"

cat > "$APP/Contents/Info.plist" <<'PLIST'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
    <key>CFBundleName</key><string>Saturn</string>
    <key>CFBundleDisplayName</key><string>Saturn</string>
    <key>CFBundleIdentifier</key><string>local.saturn.app</string>
    <key>CFBundleExecutable</key><string>Saturn</string>
    <key>CFBundleIconFile</key><string>Saturn</string>
    <key>CFBundlePackageType</key><string>APPL</string>
    <key>CFBundleShortVersionString</key><string>0.2.0</string>
    <key>CFBundleVersion</key><string>1</string>
    <key>LSMinimumSystemVersion</key><string>14.0</string>
    <key>LSUIElement</key><true/>
    <key>CFBundleURLTypes</key>
    <array>
        <dict>
            <key>CFBundleURLName</key><string>local.saturn.app</string>
            <key>CFBundleURLSchemes</key><array><string>saturn</string></array>
        </dict>
    </array>
    <key>NSLocationUsageDescription</key><string>Saturn показывает погоду там, где вы находитесь.</string>
    <key>NSLocationWhenInUseUsageDescription</key><string>Saturn показывает погоду там, где вы находитесь.</string>
    <key>NSMicrophoneUsageDescription</key><string>Saturn записывает ваш голос на встречах, которые вы попросили записать.</string>
    <key>NSAudioCaptureUsageDescription</key><string>Saturn записывает собеседников на встречах, которые вы попросили записать.</string>
    <key>NSSpeechRecognitionUsageDescription</key><string>Saturn расшифровывает записанные встречи прямо на устройстве.</string>
    <key>NSAppleEventsUsageDescription</key><string>Saturn смотрит адреса вкладок, чтобы узнать звонок в Телемосте, Zoom или Element в браузере.</string>
    <key>NSHighResolutionCapable</key><true/>
</dict>
</plist>
PLIST

# Подпись постоянным сертификатом (Apple Development): тогда связка ключей и разрешения macOS
# узнают Saturn после пересборки. Ad-hoc подпись меняется с каждой сборкой — и macOS каждый раз
# заново спрашивает пароль. Свой сертификат можно задать через SIGN_ID.
SIGN_ID="${SIGN_ID:-$(security find-identity -v -p codesigning | awk '/Apple Development/ {print $2; exit}')}"
if [ -z "$SIGN_ID" ]; then
    echo "Нет сертификата Apple Development — подписываю ad-hoc (macOS будет переспрашивать доступ)." >&2
    SIGN_ID=-
fi
codesign --force --sign "$SIGN_ID" "$APP/Contents/MacOS/whisper-cli" "$APP/Contents/MacOS/llama-server"
codesign --force --sign "$SIGN_ID" "$APP"
echo "Готово: $(pwd)/$APP"
