# Sys:Admin, an optional addon: looks at the servers its users add, over SSH. See README.md in this folder.
# Build from the repository root:  docker build -f addons/sys-admin/Dockerfile .
FROM node:24-alpine AS deps
WORKDIR /repo
COPY package.json package-lock.json ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
COPY packages/core/package.json packages/core/
COPY packages/ui/package.json packages/ui/
COPY addons/sys-admin/package.json addons/sys-admin/
COPY addons/music/package.json addons/music/
# Without what is optional: those parts are written in C and only make the SSH library faster.
RUN npm ci --omit=dev --omit=optional --ignore-scripts --workspace @gleamsuite/sys-admin && rm -rf node_modules/@gleamsuite node_modules/.package-lock.json

FROM node:24-alpine
ENV NODE_ENV=production
WORKDIR /app
COPY --from=deps /repo/node_modules ./node_modules
COPY addons/sys-admin/package.json addons/sys-admin/addon.json ./
COPY addons/sys-admin/src ./src
RUN mkdir -p /data && chown node:node /data
VOLUME /data
USER node
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s CMD wget -qO- http://127.0.0.1:8080/health >/dev/null || exit 1
# Which commit this is, for Settings.
ARG BUILD=""
ENV GLEAMSUITE_BUILD=$BUILD
CMD ["node", "src/index.ts"]
