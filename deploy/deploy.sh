#!/usr/bin/env bash
# Builds and starts the code that is checked out. To update:  git pull && bash deploy/deploy.sh
set -euo pipefail
cd "$(dirname "$0")"

docker compose build
docker compose up -d --wait db
# Keep a copy from before the migrations, except on the very first deploy.
if [[ $(docker compose exec -T db psql -U kc -d kshirsagar -Atc "select to_regclass('public.students') is not null") == t ]]; then
  ./backup.sh
fi
docker compose run --rm api node dist/migrate.js
docker compose up -d --wait --remove-orphans
docker image prune -f >/dev/null
docker compose ps
echo "Deployed. Open https://$(sed -n 's/^SITE_ADDRESS=//p' .env)"
