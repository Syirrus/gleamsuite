# Build from the repository root:  docker build -f apps/api/Dockerfile .
FROM node:24-alpine AS build
WORKDIR /repo
COPY package.json package-lock.json tsconfig.base.json ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
COPY packages/core/package.json packages/core/
COPY packages/ui/package.json packages/ui/
COPY addons/sys-admin/package.json addons/sys-admin/
COPY addons/music/package.json addons/music/
RUN npm ci --workspace @gleamsuite/api --workspace @gleamsuite/core --include-workspace-root
COPY packages/core packages/core
COPY apps/api apps/api
RUN npm run build -w @gleamsuite/api

FROM node:24-alpine AS deps
WORKDIR /repo
COPY package.json package-lock.json ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
COPY packages/core/package.json packages/core/
COPY packages/ui/package.json packages/ui/
COPY addons/sys-admin/package.json addons/sys-admin/
COPY addons/music/package.json addons/music/
RUN npm ci --omit=dev --workspace @gleamsuite/api --workspace @gleamsuite/core
# Of the PDF library, what is only for browsers stays out.
RUN cd node_modules/pdfjs-dist && rm -rf build web types image_decoders iccs legacy/web legacy/image_decoders wasm/quickjs* \
  && find legacy/build -type f ! -name pdf.min.mjs ! -name pdf.worker.mjs -delete

FROM node:24-alpine
ENV NODE_ENV=production
WORKDIR /app
COPY --from=deps /repo/node_modules ./node_modules
COPY --from=build /repo/apps/api/dist ./dist
COPY apps/api/package.json ./
ENV DATA_DIR=/data
RUN mkdir -p /data && chown node:node /data
VOLUME /data
USER node
EXPOSE 4000
# Which commit this is, for Settings.
ARG BUILD=""
ENV GLEAMSUITE_BUILD=$BUILD
CMD ["node", "dist/index.js"]
