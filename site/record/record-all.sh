#!/usr/bin/env bash
# Records every clip for the website, in both looks, into site/media.
# It builds the web app, starts a throwaway GleamSuite with the demo model and demo search, records, and stops it all.
# Needs Node 22, ffmpeg and Playwright's Chromium. Ports 3000, 4000, 9921 and 9922 must be free.
set -euo pipefail

here="$(cd "$(dirname "$0")" && pwd)"
root="$(cd "$here/../.." && pwd)"
work="$(mktemp -d)"
pids=()
stop() {
  for p in "${pids[@]}"; do kill "$p" 2>/dev/null || true; done
  rm -rf "$work"
}
trap stop EXIT

echo "Building the web app…"
npm run build -w @gleamsuite/web --prefix "$root" > "$work/build.log" 2>&1 || { cat "$work/build.log"; exit 1; }

node "$here/demo-model.mjs" > "$work/model.log" 2>&1 & pids+=($!)
node "$here/demo-search.mjs" > "$work/search.log" 2>&1 & pids+=($!)
(cd "$root/apps/api" && DATA_DIR="$work/data" APP_SECRET="demo-$(openssl rand -hex 16)" exec npx tsx src/index.ts) > "$work/api.log" 2>&1 & pids+=($!)
(cd "$root/apps/web" && exec npx next start -p 3000) > "$work/web.log" 2>&1 & pids+=($!)

echo "Waiting for GleamSuite…"
for _ in $(seq 1 60); do
  curl -fs -o /dev/null http://localhost:3000/login && break
  sleep 1
done

node "$here/record.mjs" --theme dark "$@"
node "$here/record.mjs" --theme light "$@"
echo "Done: the clips are in site/media."
