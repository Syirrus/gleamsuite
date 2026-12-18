#!/usr/bin/env sh
# One-command install: creates .env with generated secrets (if missing) and starts the stack.
set -eu
cd "$(dirname "$0")/.."

if ! command -v docker >/dev/null 2>&1; then
  echo "Docker is required. Install it from https://docs.docker.com/get-docker/ and run this again." >&2
  exit 1
fi
if ! docker compose version >/dev/null 2>&1; then
  echo "Docker Compose v2 is required (the 'docker compose' command)." >&2
  exit 1
fi

rand() { LC_ALL=C tr -dc 'A-Za-z0-9' </dev/urandom | head -c "$1"; }

if [ ! -f .env ]; then
  cat > .env <<ENV
APP_SECRET=$(rand 48)
POSTGRES_PASSWORD=$(rand 24)
S3_ACCESS_KEY=gleamsuite
S3_SECRET_KEY=$(rand 32)
PUBLIC_WEB_URL=http://localhost:3000
PUBLIC_WS_URL=ws://localhost:4000/ws
ALLOW_SIGNUP=true
# Optional AI provider (can also be set later in Settings > AI):
AI_PROVIDER=
AI_MODEL=
AI_API_KEY=
AI_BASE_URL=
ENV
  chmod 600 .env
  echo "Created .env with generated secrets."
else
  echo "Using existing .env."
fi

docker compose up -d --build
echo
echo "GleamSuite is starting at http://localhost:3000"
echo "The first account you register becomes the workspace admin."
echo "Logs: docker compose logs -f     Stop: docker compose down"
