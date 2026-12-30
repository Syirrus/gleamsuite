#!/usr/bin/env bash
# Records every clip for the website, in both looks, into site/media.
# It builds the web app, starts a throwaway GleamSuite with the demo model and demo search, records, and stops it all.
# Needs Node 24, ffmpeg and Playwright's Chromium. Ports 3000, 4000 and 9921 to 9925 must be free; where a GleamSuite is
# running already, choose others: WEB_PORT=3700 API_PORT=4700 record-all.sh
# The servers and music clips run the two addons as well, with a pretend server and made-up songs: ADDON_PORT and the
# two ports after it, 9923 to 9925 unless said.
# The speak clip also needs a speech service: STT_BASE_URL (and STT_MODEL, STT_API_KEY), as in .env.
set -euo pipefail

here="$(cd "$(dirname "$0")" && pwd)"
root="$(cd "$here/../.." && pwd)"
work="$(mktemp -d)"
web="${WEB_PORT:-3000}"
api="${API_PORT:-4000}"
export BASE="http://localhost:$web"
port="${ADDON_PORT:-9923}"
export DEMO_SERVER_PORT="$port"
sysadmin="demo-$(openssl rand -hex 16)"
music="demo-$(openssl rand -hex 16)"
pids=()
stop() {
  for p in "${pids[@]}"; do kill "$p" 2>/dev/null || true; done
  wait 2>/dev/null || true
  rm -rf "$work"
}
trap stop EXIT

echo "Building the web app…"
[ -n "${SKIP_BUILD:-}" ] || npm run build -w @gleamsuite/web --prefix "$root" > "$work/build.log" 2>&1 || { cat "$work/build.log"; exit 1; }

node "$here/demo-model.mjs" > "$work/model.log" 2>&1 & pids+=($!)
node "$here/demo-search.mjs" > "$work/search.log" 2>&1 & pids+=($!)
node "$here/demo-songs.mjs" "$work/songs"
node "$here/demo-server.ts" "$work/server" "$port" > "$work/server.log" 2>&1 & pids+=($!)
SYSADMIN_SECRET="$sysadmin" SYSADMIN_FILE="$work/servers.json" PORT=$((port + 1)) node "$root/addons/sys-admin/src/index.ts" > "$work/sysadmin.log" 2>&1 & pids+=($!)
MUSIC_SECRET="$music" MUSIC_FOLDER="$work/songs" MUSIC_DATA="$work/music" PORT=$((port + 2)) node "$root/addons/music/src/index.ts" > "$work/music.log" 2>&1 & pids+=($!)
(cd "$root/apps/api" && SYSADMIN_URL="http://127.0.0.1:$((port + 1))" SYSADMIN_SECRET="$sysadmin" MUSIC_URL="http://127.0.0.1:$((port + 2))" MUSIC_SECRET="$music" API_PORT="$api" PUBLIC_WEB_URL="$BASE" PUBLIC_WS_URL="ws://localhost:$api/ws" DATA_DIR="$work/data" APP_SECRET="demo-$(openssl rand -hex 16)" exec node --import tsx src/index.ts) > "$work/api.log" 2>&1 & pids+=($!)
(cd "$root/apps/web" && API_INTERNAL_URL="http://localhost:$api" exec node "$root/node_modules/next/dist/bin/next" start -p "$web") > "$work/web.log" 2>&1 & pids+=($!)

echo "Waiting for GleamSuite…"
for _ in $(seq 1 60); do
  curl -fs -o /dev/null "$BASE/api/auth/status" && break
  sleep 1
done

# To try things out by hand: it stays up until Ctrl+C.
[ -z "${STAY:-}" ] || { echo "Ready at $BASE"; while sleep 60; do :; done; }

node "$here/record.mjs" --theme dark "$@"
node "$here/record.mjs" --theme light "$@"
echo "Done: the clips are in site/media."
