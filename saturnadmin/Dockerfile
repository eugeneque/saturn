# whisper.cpp для расшифровки встреч веб-версии — та же версия, что в macOS (saturnmacos/scripts/vendor-llm.sh).
# Сборка идёт на самом сервере (docker compose build), поэтому GGML_NATIVE включает AVX/AVX2 его процессора.
FROM alpine:3.22 AS whisper
ARG WHISPER_TAG=v1.9.5
RUN apk add --no-cache build-base cmake git linux-headers
RUN git clone --depth 1 --branch "$WHISPER_TAG" https://github.com/ggml-org/whisper.cpp /src \
    && cmake -S /src -B /src/build -DCMAKE_BUILD_TYPE=Release -DBUILD_SHARED_LIBS=OFF -DGGML_NATIVE=ON \
        -DWHISPER_BUILD_TESTS=OFF -DWHISPER_SDL2=OFF -DWHISPER_CURL=OFF \
    && cmake --build /src/build --target whisper-cli -j "$(nproc)" \
    && cp /src/build/bin/whisper-cli /usr/local/bin/whisper-cli

FROM node:24-alpine
# ffmpeg переводит WebM/Opus из браузера в WAV 16 кГц для Whisper.
RUN apk add --no-cache ffmpeg libstdc++ libgomp
COPY --from=whisper /usr/local/bin/whisper-cli /usr/local/bin/whisper-cli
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
