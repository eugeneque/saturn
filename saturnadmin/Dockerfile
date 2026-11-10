# whisper.cpp для расшифровки встреч веб-версии — та же версия, что в macOS (saturnmacos/scripts/vendor-llm.sh).
# Сборка идёт на самом сервере (docker compose build), поэтому GGML_NATIVE включает AVX/AVX2 его процессора.
# Образ на Debian, а не на Alpine: готовая сборка sherpa-onnx (разделение голосов) собрана под glibc.
FROM debian:bookworm-slim AS whisper
ARG WHISPER_TAG=v1.9.5
RUN apt-get update && apt-get install -y --no-install-recommends build-essential cmake git ca-certificates && rm -rf /var/lib/apt/lists/*
RUN git clone --depth 1 --branch "$WHISPER_TAG" https://github.com/ggml-org/whisper.cpp /src \
    && cmake -S /src -B /src/build -DCMAKE_BUILD_TYPE=Release -DBUILD_SHARED_LIBS=OFF -DGGML_NATIVE=ON \
        -DWHISPER_BUILD_TESTS=OFF -DWHISPER_SDL2=OFF -DWHISPER_CURL=OFF \
    && cmake --build /src/build --target whisper-cli -j "$(nproc)" \
    && cp /src/build/bin/whisper-cli /usr/local/bin/whisper-cli

# Разделение собеседников по голосам — та же версия sherpa-onnx, что в macOS; архив сверяется по sha256.
FROM debian:bookworm-slim AS sherpa
ARG SHERPA_TAG=v2.0.1
ARG SHERPA_SHA256=b3b095f619059d54914027ff38f8a0a132ea3bbc5df32a212a9743a8bd1467b2
RUN apt-get update && apt-get install -y --no-install-recommends curl ca-certificates bzip2 && rm -rf /var/lib/apt/lists/*
RUN pkg="sherpa-onnx-$SHERPA_TAG-linux-x64-shared-no-tts" \
    && curl -L --fail -s -o /tmp/sherpa.tar.bz2 "https://github.com/k2-fsa/sherpa-onnx/releases/download/$SHERPA_TAG/$pkg.tar.bz2" \
    && echo "$SHERPA_SHA256  /tmp/sherpa.tar.bz2" | sha256sum -c - \
    && mkdir -p /opt/sherpa \
    && tar xjf /tmp/sherpa.tar.bz2 -C /opt/sherpa --strip-components 1 "$pkg/bin/sherpa-onnx-offline-speaker-diarization" "$pkg/lib" \
    && rm /tmp/sherpa.tar.bz2

FROM node:24-bookworm-slim
# ffmpeg переводит WebM/Opus из браузера в WAV 16 кГц для Whisper; wget — для healthcheck.
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg libgomp1 wget && rm -rf /var/lib/apt/lists/*
COPY --from=whisper /usr/local/bin/whisper-cli /usr/local/bin/whisper-cli
COPY --from=sherpa /opt/sherpa /opt/sherpa
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY src ./src
COPY public ./public
ENV HOST=0.0.0.0 PORT=8787 DATA_DIR=/data TRUST_PROXY=1
VOLUME /data
EXPOSE 8787
USER node
CMD ["node", "src/server.ts"]
