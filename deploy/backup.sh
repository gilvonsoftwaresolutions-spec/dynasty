#!/usr/bin/env bash
# Backs up the database and the uploaded files of this server (task 327). See docs/backup-and-restore.md.
# Run by the dynasty-backup timer every day; also safe to run by hand, as the deploy user.
# Settings in /opt/dynasty-metro/.env:
#   BACKUP_KEEP_DAYS  older backups are deleted (default 14)
#   BACKUP_REMOTE     an rclone destination outside this server, for example offsite:dynasty-backups
# With /opt/dynasty-metro/backup-public-key.asc the backup is encrypted. Nothing leaves the server
# without it. A failure is sent to ALERT_WEBHOOK_URL.
set -euo pipefail
umask 077
here=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
# shellcheck source=deploy/lib.sh
. "$here/lib.sh"
# shellcheck source=deploy/backup-lib.sh
. "$here/backup-lib.sh"

work=''
environment=unknown
finish() {
  local code=$?
  if [[ -n "$work" ]]; then rm -rf "$work"; fi
  if [[ $code -ne 0 && -f "$env_file" ]]; then
    local webhook
    webhook=$(setting ALERT_WEBHOOK_URL)
    if [[ -n "$webhook" ]]; then
      curl --silent --show-error --fail --max-time 10 --header 'content-type: application/json' \
        --data "{\"text\":\"[$environment] backup: The backup FAILED on this server. See: journalctl -u dynasty-backup\"}" \
        "$webhook" >/dev/null || echo "The alert could not be sent." >&2
    fi
  fi
  exit "$code"
}
trap finish EXIT

load_server
keep_days=$(setting BACKUP_KEEP_DAYS)
keep_days=${keep_days:-14}
[[ "$keep_days" =~ ^[1-9][0-9]{0,3}$ ]] || die "BACKUP_KEEP_DAYS must be a whole number of days, 1 or more."
remote=$(setting BACKUP_REMOTE)
key="$root/backup-public-key.asc"
[[ -z "$remote" || -f "$key" ]] ||
  die "BACKUP_REMOTE is set but $key is missing. Backups never leave the server unencrypted."

backups="$root/backups"
mkdir -p "$backups"
exec 8>"$root/backup.lock"
flock -n 8 || die "A backup or restore is already running."
rm -rf "$backups"/.work.* "$backups"/*.partial # left by a run that was killed
work=$(mktemp -d "$backups/.work.XXXXXX")

# The database first: a file uploaded while this runs is then extra, never missing.
echo "Backing up the database"
in_database pg_dump -U dynasty -d dynasty_metro --format=custom </dev/null >"$work/database.dump"
in_database pg_restore --list <"$work/database.dump" >/dev/null ||
  die "The database backup cannot be read back."
query dynasty_metro 'SELECT name FROM schema_migrations ORDER BY name' >"$work/migrations.txt"

echo "Backing up the uploaded files"
status=0
in_files tar -C /files --numeric-owner -cf - . </dev/null >"$work/files.tar" || status=$?
# tar gives 1 when a file changed while it was read; the archive is still complete.
[[ $status -le 1 ]] || die "The uploaded files could not be read."
tar -tf "$work/files.tar" >/dev/null || die "The files backup cannot be read back."

stamp=$(date -u +%Y%m%dT%H%M%SZ)
printf 'environment=%s\ntag=%s\ntaken_at=%s\n' \
  "$environment" "$tag" "$(date -u +%Y-%m-%dT%H:%M:%SZ)" >"$work/info.txt"
parts=(database.dump files.tar migrations.txt info.txt)
(cd "$work" && sha256sum "${parts[@]}" >SHA256SUMS)

name="dynasty-$environment-$stamp.tar"
if [[ -f "$key" ]]; then
  name+=.gpg
  tar -C "$work" -cf - "${parts[@]}" SHA256SUMS |
    gpg --homedir "$work" --batch --quiet --trust-model always --recipient-file "$key" \
      --encrypt >"$backups/$name.partial"
else
  echo "WARNING: no $key, so this backup is not encrypted." >&2
  tar -C "$work" -cf "$backups/$name.partial" "${parts[@]}" SHA256SUMS
fi
mv "$backups/$name.partial" "$backups/$name"
echo "Saved $backups/$name"

if [[ -n "$remote" ]]; then
  echo "Copying it off the server"
  rclone copyto "$backups/$name" "${remote%/}/$name" || die "The copy to $remote failed."
  # Only after the new copy has arrived, so the last good one is never the one removed.
  rclone delete --min-age "${keep_days}d" --include "dynasty-$environment-*" "${remote%/}" ||
    die "Old copies at $remote could not be removed."
fi
find "$backups" -maxdepth 1 -type f -name "dynasty-$environment-*" ! -name "$name" \
  -mmin "+$((keep_days * 1440))" -delete

if [[ -z "$remote" ]]; then
  echo "WARNING: BACKUP_REMOTE is empty. If this server is lost, this backup is lost with it." >&2
  [[ "$environment" != production ]] || die "Production backups must be copied off the server."
fi
printf '%s %s\n' "$stamp" "$name" >"$backups/last-success"
echo "Backup finished."
