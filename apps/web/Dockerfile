# Build from the repository root:  docker build -f apps/web/Dockerfile .
FROM node:24-alpine AS build
WORKDIR /repo
ENV NEXT_TELEMETRY_DISABLED=1
COPY package.json package-lock.json tsconfig.base.json ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
COPY packages/core/package.json packages/core/
COPY packages/ui/package.json packages/ui/
COPY addons/sys-admin/package.json addons/sys-admin/
COPY addons/music/package.json addons/music/
RUN npm ci --workspace @gleamsuite/web --workspace @gleamsuite/core --workspace @gleamsuite/ui --include-workspace-root
COPY packages packages
COPY apps/web apps/web
# The libraries for Python in Re:Search, checked against their sums. The browser gets them from here and from nowhere else.
RUN node apps/web/kit/build.mjs --python
# Which commit this is, for Settings.
ARG BUILD=""
RUN NEXT_PUBLIC_BUILD="$BUILD" npm run build -w @gleamsuite/web

FROM node:24-alpine
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 PORT=3000 HOSTNAME=0.0.0.0
WORKDIR /app
# Standalone output keeps the monorepo layout: server.js lives in apps/web.
COPY --from=build /repo/apps/web/.next/standalone ./
COPY --from=build /repo/apps/web/.next/static ./apps/web/.next/static
COPY --from=build /repo/apps/web/public ./apps/web/public
# Carries the live connection of open files, which Next does not.
COPY apps/web/live.cjs ./apps/web/live.cjs
USER node
EXPOSE 3000
CMD ["node", "-r", "./apps/web/live.cjs", "apps/web/server.js"]
