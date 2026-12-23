# Optional service: turns speech into text for the microphone in GleamSuite, with Whisper (whisper.cpp) on this machine.
# Off by default; see "Dictation" in the README. The speech model is part of the image, so it needs no internet.
FROM alpine:3.23 AS build
RUN apk add --no-cache build-base cmake git linux-headers
WORKDIR /src
# v1.9.6
RUN git init -q . \
  && git fetch -q --depth 1 https://github.com/ggml-org/whisper.cpp 96ec4d9823e9d0211944172da35f9f29134af990 \
  && git checkout -q FETCH_HEAD
# Built for every kind of processor; the fastest one that this machine can run is picked at the start.
# On ARM, without loading vectors in pairs: Docker Desktop on Apple processors does that some 14 times slower than it
# should, which made reading a sentence take four times as long. Other ARM machines lose next to nothing.
RUN if [ "$(uname -m)" = aarch64 ]; then export CFLAGS="--param=aarch64-ldp-policy=never --param=aarch64-stp-policy=never"; export CXXFLAGS="$CFLAGS"; fi \
  && cmake -B build -DCMAKE_BUILD_TYPE=Release -DBUILD_SHARED_LIBS=ON -DGGML_NATIVE=OFF -DGGML_BACKEND_DL=ON -DGGML_CPU_ALL_VARIANTS=ON -DWHISPER_BUILD_TESTS=OFF \
  && cmake --build build --target whisper-server -j "$(nproc)" \
  && mkdir /out && find build -name '*.so*' -exec cp -P {} /out/ \; && cp build/bin/whisper-server LICENSE /out/ && strip /out/*.so* /out/whisper-server

FROM node:24-alpine
RUN apk add --no-cache ffmpeg libgomp libstdc++
WORKDIR /app
ADD --chmod=644 --checksum=sha256:ae85e4a935d7a567bd102fe55afc16bb595bdb618e11b2fc7591bc08120411bb \
  https://huggingface.co/ggerganov/whisper.cpp/resolve/5359861c739e955e79d9a303bcbc70fb988958b1/ggml-small-q5_1.bin model.bin
COPY --from=build /out whisper
COPY server.mjs .
USER node
EXPOSE 8080
HEALTHCHECK --interval=10s --timeout=3s --start-period=60s CMD wget -qO- http://127.0.0.1:8080/health || exit 1
CMD ["node", "server.mjs"]
