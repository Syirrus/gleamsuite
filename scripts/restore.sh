#!/usr/bin/env sh
# Restores a backup made by ./scripts/backup.sh into this Docker install.
# This REPLACES everything in the running install with the contents of the backup.
#
#   ./scripts/restore.sh backups/2026-12-18_101500
#
# On a new machine: copy the project folder and the backup over, put the backup's `env` file in
# place as .env (it holds APP_SECRET), then run this.
set -eu
cd "$(dirname "$0")/.."

src="${1:-}"
[ -n "$src" ] && [ -f "$src/database.sql.gz" ] && [ -f "$src/files.tar.gz" ] || {
  echo "Usage: ./scripts/restore.sh <backup folder>   (the folder must hold database.sql.gz and files.tar.gz)" >&2
  exit 1
}
command -v docker >/dev/null 2>&1 || { echo "Docker was not found." >&2; exit 1; }

if [ ! -f .env ] && [ -f "$src/env" ]; then
  cp "$src/env" .env
  chmod 600 .env
  echo "Restored .env from the backup."
fi

echo "This replaces ALL documents, files and accounts in this install with the backup from:"
echo "  $src"
printf "Type yes to continue: "
read -r answer
[ "$answer" = "yes" ] || { echo "Nothing was changed."; exit 1; }

echo "Stopping the app..."
docker compose up -d postgres redis
docker compose stop web api

echo "Restoring the database..."
docker compose exec -T postgres psql -q -U gleam -d postgres -c "drop database if exists gleamsuite with (force)" -c "create database gleamsuite owner gleam"
gzip -dc "$src/database.sql.gz" | docker compose exec -T postgres psql -q -v ON_ERROR_STOP=1 -U gleam -d gleamsuite >/dev/null

echo "Restoring uploaded files..."
docker compose run --rm -T --no-deps --entrypoint sh api -c "find /data -mindepth 1 -delete && tar -C /data -xzf -" < "$src/files.tar.gz"

if [ -f "$src/sysadmin.tar.gz" ]; then
  echo "Restoring the servers of Sys:Admin..."
  docker compose --profile sysadmin stop sysadmin
  docker compose --profile sysadmin run --rm -T --no-deps --entrypoint sh sysadmin -c "find /data -mindepth 1 -delete && tar -C /data -xzf -" < "$src/sysadmin.tar.gz"
  docker compose --profile sysadmin up -d sysadmin
fi

echo "Starting the app..."
docker compose up -d
echo "Done. Sign in and check a few documents."
