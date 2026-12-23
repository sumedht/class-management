#!/usr/bin/env bash
# Replaces ALL current data with a backup:  bash deploy/restore.sh /var/backups/kc/<file>.dump
set -euo pipefail
file=$(realpath "${1:?Usage: bash deploy/restore.sh <backup file>}")
cd "$(dirname "$0")"

docker compose up -d --wait db
docker compose exec -T db pg_restore --list <"$file" >/dev/null
read -rp "This replaces ALL current data with $(basename "$file"). Type RESTORE to continue: " answer
[[ $answer == RESTORE ]] || { echo "Cancelled."; exit 1; }

./backup.sh
docker compose stop api
docker compose exec -T db dropdb -U kc --force kshirsagar
docker compose exec -T db createdb -U kc kshirsagar
docker compose exec -T db pg_restore -U kc -d kshirsagar --exit-on-error <"$file"
docker compose run --rm api node dist/migrate.js
docker compose up -d --wait
echo "Restored $(basename "$file")."
