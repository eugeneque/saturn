#!/bin/bash
# Готовит локальные модели для встреч в ./vendor (один раз, потом только проверяет):
# расшифровка — whisper-cli из whisper.cpp + large-v3-turbo Q5_0 и детектор речи Silero,
# саммари — llama-server из llama.cpp + Qwen3-4B-Instruct-2507 Q4_K_M. Обе программы — статически, Metal внутри.
# Разделение собеседников по голосам — готовая сборка sherpa-onnx (программа + onnxruntime), её модели Artifact докачивает сам.
# Те же файлы разворачиваются на сервере веб-версии.
set -euo pipefail
cd "$(dirname "$0")/.."

LLAMA_TAG=v0.7.0
MODEL=Qwen3-4B-Instruct-2507-Q4_K_M.gguf
MODEL_URL="https://huggingface.co/unsloth/Qwen3-4B-Instruct-2507-GGUF/resolve/main/$MODEL"
MODEL_SHA256=3605803b982cb64aead44f6c1b2ae36e3acdb41d8e46c8a94c6533bc4c67e597

WHISPER_TAG=v1.9.5

SHERPA_TAG=v2.0.1
SHERPA_PKG=sherpa-onnx-$SHERPA_TAG-osx-arm64-shared-no-tts
SHERPA_SHA256=4fcc6c77c8d8d2e2f04cfdc17c6fd224c01469b78529370eb9d8e0e5ec97ac79
HF=https://huggingface.co

# Скачивает файл в vendor/models и сверяет sha256.
fetch() {
    local file=$1 url=$2 sha=$3
    if [ ! -f "vendor/models/$file" ]; then
        echo "Скачиваю $file…"
        curl -L --fail -# -o "vendor/models/$file.part" "$url"
        mv "vendor/models/$file.part" "vendor/models/$file"
    fi
    echo "$sha  vendor/models/$file" | shasum -a 256 -c --status || { echo "Контрольная сумма $file не сошлась" >&2; exit 1; }
}

command -v cmake >/dev/null || { echo "Нужен cmake: brew install cmake" >&2; exit 1; }

WHISPER=vendor/whisper.cpp/build/bin/whisper-cli
if [ ! -x "$WHISPER" ]; then
    [ -d vendor/whisper.cpp ] || git clone --depth 1 --branch "$WHISPER_TAG" https://github.com/ggml-org/whisper.cpp vendor/whisper.cpp
    cmake -S vendor/whisper.cpp -B vendor/whisper.cpp/build -DCMAKE_BUILD_TYPE=Release -DBUILD_SHARED_LIBS=OFF \
        -DGGML_NATIVE=OFF -DGGML_METAL=ON -DGGML_METAL_EMBED_LIBRARY=ON \
        -DWHISPER_BUILD_TESTS=OFF -DWHISPER_SDL2=OFF -DWHISPER_CURL=OFF -DCMAKE_OSX_DEPLOYMENT_TARGET=14.0 >/dev/null
    cmake --build vendor/whisper.cpp/build --target whisper-cli -j "$(sysctl -n hw.ncpu)" >/dev/null
fi

SERVER=vendor/llama.cpp/build/bin/llama-server
if [ ! -x "$SERVER" ]; then
    [ -d vendor/llama.cpp ] || git clone --depth 1 --branch "$LLAMA_TAG" https://github.com/ggml-org/llama.cpp vendor/llama.cpp
    cmake -S vendor/llama.cpp -B vendor/llama.cpp/build -DCMAKE_BUILD_TYPE=Release -DBUILD_SHARED_LIBS=OFF \
        -DGGML_NATIVE=OFF -DGGML_METAL=ON -DGGML_METAL_EMBED_LIBRARY=ON \
        -DLLAMA_BUILD_TESTS=OFF -DLLAMA_BUILD_EXAMPLES=OFF -DLLAMA_BUILD_UI=OFF -DLLAMA_USE_PREBUILT_UI=OFF \
        -DLLAMA_OPENSSL=OFF -DCMAKE_OSX_DEPLOYMENT_TARGET=14.0 >/dev/null
    cmake --build vendor/llama.cpp/build --target llama-server -j "$(sysctl -n hw.ncpu)" >/dev/null
fi

SHERPA=vendor/sherpa/bin/sherpa-onnx-offline-speaker-diarization
if [ ! -x "$SHERPA" ]; then
    mkdir -p vendor/sherpa
    curl -L --fail -s -o vendor/sherpa/pkg.tar.bz2 "https://github.com/k2-fsa/sherpa-onnx/releases/download/$SHERPA_TAG/$SHERPA_PKG.tar.bz2"
    echo "$SHERPA_SHA256  vendor/sherpa/pkg.tar.bz2" | shasum -a 256 -c --status || { echo "Контрольная сумма sherpa-onnx не сошлась" >&2; exit 1; }
    tar xjf vendor/sherpa/pkg.tar.bz2 -C vendor/sherpa --strip-components 1 \
        "$SHERPA_PKG/bin/sherpa-onnx-offline-speaker-diarization" "$SHERPA_PKG/lib/libonnxruntime.dylib"
    rm vendor/sherpa/pkg.tar.bz2
fi

# Сборка приложения моделей не берёт (их скачивает сам Artifact) — без BUNDLE_MODELS=1 только программы.
[ "${BUNDLE_MODELS:-1}" = 1 ] || exit 0
mkdir -p vendor/models
fetch ggml-large-v3-turbo-q5_0.bin "$HF/ggerganov/whisper.cpp/resolve/main/ggml-large-v3-turbo-q5_0.bin" \
    394221709cd5ad1f40c46e6031ca61bce88931e6e088c188294c6d5a55ffa7e2
fetch ggml-silero-v6.2.0.bin "$HF/ggml-org/whisper-vad/resolve/main/ggml-silero-v6.2.0.bin" \
    2aa269b785eeb53a82983a20501ddf7c1d9c48e33ab63a41391ac6c9f7fb6987
fetch "$MODEL" "$MODEL_URL" "$MODEL_SHA256"
