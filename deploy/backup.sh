#!/usr/bin/env bash
# Saves the whole database to /var/backups/kc and keeps 30 days of copies.
# If OFFSITE_REMOTE is set in deploy/.env (an rclone remote such as gdrive:kc-backups),
# each copy is uploaded there too.
set -euo pipefail
cd "$(dirname "$0")"
umask 077

dir=${BACKUP_DIR:-/var/backups/kc}
file=$dir/kshirsagar-$(date +%Y-%m-%d-%H%M%S).dump
mkdir -p "$dir"
trap 'rm -f "$file.partial"' EXIT

docker compose exec -T db pg_dump -U kc -d kshirsagar -Fc >"$file.partial"
# A dump that cannot be listed is not a backup.
docker compose exec -T db pg_restore --list <"$file.partial" >/dev/null
mv "$file.partial" "$file"
find "$dir" -name 'kshirsagar-*.dump' -mtime +30 -delete
echo "Backup saved: $file"

remote=$(sed -n 's/^OFFSITE_REMOTE=//p' .env)
if [[ -n $remote ]]; then
  rclone copy "$file" "$remote"
  echo "Uploaded to $remote"
fi
