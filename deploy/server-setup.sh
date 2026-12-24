#!/usr/bin/env bash
# Prepares a new Ubuntu 24.04 server for one environment. Run once, as root, on that server.
# Safe to run again: it never replaces an existing settings file or password.
# Usage: server-setup.sh <staging|production> <api-domain> <restaurant-domain> <admin-domain> <ssh-public-key-file>
set -euo pipefail
here=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
# shellcheck source=deploy/lib.sh
. "$here/lib.sh"

[[ $# -eq 5 ]] || die "Usage: server-setup.sh <staging|production> <api-domain> <restaurant-domain> <admin-domain> <ssh-public-key-file>"
environment=$1 api=$2 restaurant=$3 admin=$4 key_file=$5
check_environment "$environment"
for domain in "$api" "$restaurant" "$admin"; do
  [[ "$domain" =~ ^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$ ]] ||
    die "Not a domain name: $domain"
done
[[ -f "$key_file" ]] || die "Key file not found: $key_file"
grep -q '^ssh-\|^ecdsa-' "$key_file" || die "$key_file is not an SSH public key."
[[ $(id -u) -eq 0 ]] || die "Run this as root (sudo)."

user=${DEPLOY_USER:-deploy}
root=${DEPLOY_ROOT:-/opt/dynasty-metro}

if ! command -v docker >/dev/null || ! docker compose version >/dev/null 2>&1; then
  apt-get update
  DEBIAN_FRONTEND=noninteractive apt-get install -y docker.io docker-compose-v2
fi
if ! command -v curl >/dev/null || ! command -v openssl >/dev/null; then
  apt-get update
  DEBIAN_FRONTEND=noninteractive apt-get install -y curl openssl
fi
if ! command -v gpg >/dev/null || ! command -v rclone >/dev/null; then
  apt-get update
  DEBIAN_FRONTEND=noninteractive apt-get install -y gnupg rclone
fi
if command -v systemctl >/dev/null && [[ -d /run/systemd/system ]]; then
  systemctl enable --now docker
fi

# A member of the docker group can control the whole server, so guard this user's key well.
id "$user" >/dev/null 2>&1 || useradd --create-home --shell /bin/bash "$user"
usermod --append --groups docker "$user"
home=$(getent passwd "$user" | cut -d: -f6)
install -d -m 700 -o "$user" -g "$user" "$home/.ssh"
touch "$home/.ssh/authorized_keys"
grep -qxF "$(cat "$key_file")" "$home/.ssh/authorized_keys" ||
  printf '%s\n' "$(cat "$key_file")" >>"$home/.ssh/authorized_keys"
chown "$user:$user" "$home/.ssh/authorized_keys"
chmod 600 "$home/.ssh/authorized_keys"

install -d -m 750 -o "$user" -g "$user" "$root" "$root/releases"
if [[ -f "$root/.env" ]]; then
  grep -qx "APP_ENV=$environment" "$root/.env" ||
    die "$root/.env belongs to another environment. It was not changed."
  echo "Kept the existing $root/.env"
else
  (
    umask 077
    cat >"$root/.env" <<SETTINGS
APP_ENV=$environment
API_DOMAIN=$api
RESTAURANT_DOMAIN=$restaurant
ADMIN_DOMAIN=$admin
POSTGRES_PASSWORD=$(openssl rand -hex 24)
REDIS_PASSWORD=$(openssl rand -hex 24)
ALERT_WEBHOOK_URL=
SETTINGS
  )
  chown "$user:$user" "$root/.env"
  echo "Created $root/.env with new passwords"
fi
# Signs download links (task 219). Added to older settings files too; an existing one is kept.
[[ -z $(tail -c 1 "$root/.env") ]] || echo >>"$root/.env"
grep -q '^FILE_URL_SECRET=.' "$root/.env" ||
  printf 'FILE_URL_SECRET=%s\n' "$(openssl rand -hex 32)" >>"$root/.env"
[[ -z $(tail -c 1 "$root/.env") ]] || echo >>"$root/.env"
grep -q '^AUTH_TOKEN_SECRET=.' "$root/.env" ||
  printf 'AUTH_TOKEN_SECRET=%s\n' "$(openssl rand -hex 32)" >>"$root/.env"
# Protects the two-factor secrets of staff (task 8). Never replaced: that would lock staff out.
[[ -z $(tail -c 1 "$root/.env") ]] || echo >>"$root/.env"
grep -q '^MFA_SECRET_KEY=.' "$root/.env" ||
  printf 'MFA_SECRET_KEY=%s\n' "$(openssl rand -hex 32)" >>"$root/.env"
# Backup settings (task 327). Added to older settings files too; existing values are kept.
[[ -z $(tail -c 1 "$root/.env") ]] || echo >>"$root/.env"
grep -q '^BACKUP_KEEP_DAYS=' "$root/.env" || printf 'BACKUP_KEEP_DAYS=14\n' >>"$root/.env"
grep -q '^BACKUP_REMOTE=' "$root/.env" || printf 'BACKUP_REMOTE=\n' >>"$root/.env"

# A backup every day at 23:00 UTC (02:00 in Kenya). A missed one runs when the server is back.
units=${SYSTEMD_DIR:-/etc/systemd/system}
mkdir -p "$units"
cat >"$units/dynasty-backup.service" <<UNIT
[Unit]
Description=Dynasty Metro backup of database and files
ConditionPathExists=$root/bin/backup.sh
After=docker.service

[Service]
Type=oneshot
User=$user
Environment=DEPLOY_ROOT=$root
ExecStart=/bin/bash $root/bin/backup.sh
UNIT
cat >"$units/dynasty-backup.timer" <<UNIT
[Unit]
Description=Daily Dynasty Metro backup

[Timer]
OnCalendar=*-*-* 23:00:00 UTC
Persistent=true

[Install]
WantedBy=timers.target
UNIT
if command -v systemctl >/dev/null && [[ -d /run/systemd/system ]]; then
  systemctl daemon-reload
  systemctl enable --now dynasty-backup.timer
fi
echo "The $environment server is ready."
