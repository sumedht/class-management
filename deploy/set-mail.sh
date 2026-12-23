#!/usr/bin/env bash
# Sets up the email that carries owner password reset links. Run on the server as root:
#   bash deploy/set-mail.sh
# Needs a Gmail address with 2-Step Verification on, and an app password made for it.
set -euo pipefail
cd "$(dirname "$0")"
[[ -f .env ]] || { echo "Run setup-server.sh first." >&2; exit 1; }

read -rp 'Gmail address that receives the reset links: ' email
[[ $email =~ ^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$ ]] || { echo "That is not an email address." >&2; exit 1; }
read -rsp 'App password (16 letters, not shown while typing): ' pass
echo
pass=${pass//[[:space:]]/}
[[ $pass =~ ^[A-Za-z0-9]{16}$ ]] || { echo "A Google app password has 16 letters. Nothing was changed." >&2; exit 1; }

umask 077
tmp=$(mktemp .env.XXXXXX)
trap 'rm -f "$tmp"' EXIT
grep -vE '^(OWNER_EMAIL|SMTP_USER|SMTP_PASS)=' .env >"$tmp"
printf 'OWNER_EMAIL=%s\nSMTP_USER=%s\nSMTP_PASS=%s\n' "$email" "$email" "$pass" >>"$tmp"
mv "$tmp" .env

docker compose run --rm api node dist/cli.js test-email
docker compose up -d --wait api
echo "Done. Check that the test email arrived."
