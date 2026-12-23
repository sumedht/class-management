#!/usr/bin/env bash
# Prepares a fresh Ubuntu 24.04 server, then deploys. Run once as root; safe to run again.
#   bash deploy/setup-server.sh admin.kshirsagarclasses.in
set -euo pipefail
cd "$(dirname "$0")"

site=${1:?Usage: bash deploy/setup-server.sh <address, e.g. admin.kshirsagarclasses.in>}
[[ $EUID -eq 0 ]] || { echo "Run this as root." >&2; exit 1; }

export DEBIAN_FRONTEND=noninteractive
timedatectl set-timezone Asia/Kolkata
apt-get update -q
apt-get install -yq ca-certificates cron curl fail2ban git openssl ufw unattended-upgrades

# Security updates install themselves; fail2ban blocks repeated SSH password guesses.
printf 'APT::Periodic::Update-Package-Lists "1";\nAPT::Periodic::Unattended-Upgrade "1";\n' \
  >/etc/apt/apt.conf.d/20auto-upgrades
systemctl enable --now cron fail2ban

ufw allow OpenSSH
ufw allow 80/tcp
ufw allow 443
ufw --force enable

# Extra memory so builds fit on the 4 GB plan.
if [[ -z $(swapon --show) ]]; then
  fallocate -l 2G /swapfile
  chmod 600 /swapfile
  mkswap /swapfile
  swapon /swapfile
  grep -q '^/swapfile ' /etc/fstab || echo '/swapfile none swap sw 0 0' >>/etc/fstab
fi

if ! docker compose version >/dev/null 2>&1; then
  install -m 0755 -d /etc/apt/keyrings
  curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
  . /etc/os-release
  echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu $VERSION_CODENAME stable" \
    >/etc/apt/sources.list.d/docker.list
  apt-get update -q
  apt-get install -yq docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
fi
systemctl enable --now docker

# The database password is generated here and never leaves the server.
if [[ ! -f .env ]]; then
  (umask 077; printf 'SITE_ADDRESS=%s\nDB_PASSWORD=%s\n' "$site" "$(openssl rand -hex 24)" >.env)
fi

# Database backup every night at 1:30 AM India time.
echo "30 1 * * * root bash $PWD/backup.sh >>/var/log/kc-backup.log 2>&1" >/etc/cron.d/kc-backup

./deploy.sh
