#!/usr/bin/env sh
# Backs up a Docker install of GleamSuite into one folder:
#   database.sql.gz  everything typed into Docs, Sheets and Slides, plus names, folders, sharing and accounts
#   files.tar.gz     uploaded files and pictures
#   sysadmin.tar.gz  the servers of the sys:admin addon with their encrypted keys, when it is running
#   env              a copy of .env (holds APP_SECRET, which is needed to read stored API keys, and SYSADMIN_SECRET)
#
#   ./scripts/backup.sh                 writes to ./backups/<date-time>/
#   ./scripts/backup.sh /mnt/nas/gleam  writes to /mnt/nas/gleam/<date-time>/
#
# The app keeps running. The database is dumped first, so a file uploaded during the backup can
# only be extra, never missing. Files kept in S3-compatible storage are not included: back those
# up with your storage provider's tools.
set -eu
cd "$(dirname "$0")/.."

command -v docker >/dev/null 2>&1 || { echo "Docker was not found. Run this on the machine that runs GleamSuite." >&2; exit 1; }
[ -n "$(docker compose ps -q postgres 2>/dev/null)" ] || { echo "GleamSuite is not running here. Start it with: docker compose up -d" >&2; exit 1; }

root="${1:-./backups}"
dest="$root/$(date +%Y-%m-%d_%H%M%S)"
mkdir -p "$dest"
chmod 700 "$dest"

echo "Backing up the database..."
docker compose exec -T postgres pg_dump -U gleam -d gleamsuite --no-owner | gzip > "$dest/database.sql.gz"

echo "Backing up uploaded files..."
docker compose exec -T api tar -C /data -czf - . > "$dest/files.tar.gz"

if [ -n "$(docker compose --profile sysadmin ps -q sysadmin 2>/dev/null)" ]; then
  echo "Backing up the servers of sys:admin..."
  docker compose --profile sysadmin exec -T sysadmin tar -C /data -czf - . > "$dest/sysadmin.tar.gz"
fi

if [ -f .env ]; then
  cp .env "$dest/env"
  chmod 600 "$dest/env"
fi

# A dump that ends without this marker was cut short.
gzip -dc "$dest/database.sql.gz" | tail -n 5 | grep -q "PostgreSQL database dump complete" || {
  echo "The database backup looks incomplete. Do not rely on $dest." >&2
  exit 1
}

echo "Done: $dest"
du -sh "$dest" | awk '{print "Size: " $1}'
echo "Keep this folder private: it holds every document and the secret key."
