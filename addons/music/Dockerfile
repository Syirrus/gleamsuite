# Music, an optional addon: plays the music from one folder, which it only reads. See README.md in this folder.
# Build from the repository root:  docker build -f addons/music/Dockerfile .
FROM node:24-alpine AS deps
WORKDIR /repo
COPY package.json package-lock.json ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
COPY packages/core/package.json packages/core/
COPY packages/ui/package.json packages/ui/
COPY addons/sys-admin/package.json addons/sys-admin/
COPY addons/music/package.json addons/music/
RUN npm ci --omit=dev --ignore-scripts --workspace @gleamsuite/music && rm -rf node_modules/@gleamsuite node_modules/.package-lock.json
# Of what runs the network for the notes, only the part for this place: 15 MB of 150.
RUN cd node_modules/onnxruntime-web && rm -rf lib docs && find dist -type f ! -name ort.wasm.bundle.min.mjs ! -name ort-wasm-simd-threaded.mjs ! -name ort-wasm-simd-threaded.wasm -delete

FROM node:24-alpine
ENV NODE_ENV=production
WORKDIR /app
# Opens the songs that are listened to for the moving pictures. See src/sound.ts.
RUN apk add --no-cache ffmpeg
COPY --from=deps /repo/node_modules ./node_modules
COPY addons/music/package.json addons/music/addon.json ./
COPY addons/music/src ./src
COPY addons/music/model ./model
# Says at once if something is missing that it needs to write down notes.
RUN node --input-type=module -e "import('/app/src/notes.ts').then((m) => m.Scribe.open()).then(() => process.exit(0))"
RUN mkdir -p /data /music && chown node:node /data
VOLUME /data
USER node
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s CMD wget -qO- http://127.0.0.1:8080/health >/dev/null || exit 1
# Which commit this is, for Settings.
ARG BUILD=""
ENV GLEAMSUITE_BUILD=$BUILD
CMD ["node", "--disable-warning=ExperimentalWarning", "src/index.ts"]
