#!/usr/bin/env bash
# Puts a backup back on this server (task 327). Read docs/backup-and-restore.md first.
# Usage: restore.sh <backup.tar> --replace-data <environment of THIS server>
# An encrypted .tar.gpg is decrypted first, on the computer that holds the private key.
# The database is restored beside the current one and swapped in only if that fully succeeds.
# What was there before is kept, named with the time: a database dynasty_before_restore_<time> and
# backups/before-restore-files-<time>.tar.
set -euo pipefail
umask 077
here=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
# shellcheck source=deploy/lib.sh
. "$here/lib.sh"
# shellcheck source=deploy/backup-lib.sh
. "$here/backup-lib.sh"

usage="Usage: restore.sh <backup.tar> --replace-data <environment of this server>"
[[ $# -eq 3 && "$2" == --replace-data ]] || die "$usage"
file=$1 confirmed=$3
load_server
[[ "$confirmed" == "$environment" ]] ||
  die "This is the $environment server, not '$confirmed'. Nothing was changed."
[[ -f "$file" ]] || die "Backup file not found: $file"
[[ "$file" != *.gpg ]] || die "Decrypt it first: gpg --output backup.tar --decrypt ${file##*/}"

mkdir -p "$root/backups"
exec 8>"$root/backup.lock" 9>"$root/deploy.lock"
flock -n 8 || die "A backup or restore is already running."
flock -n 9 || die "A deployment is running."
work=$(mktemp -d "$root/backups/.work.XXXXXX")
trap 'rm -rf "$work"' EXIT

parts=(database.dump files.tar migrations.txt info.txt)
tar -C "$work" -xf "$file" "${parts[@]}" SHA256SUMS || die "This is not a complete backup file."
(cd "$work" && sha256sum --quiet --strict --check SHA256SUMS) ||
  die "The backup is damaged. Nothing was changed."
from=$(sed -n 's/^environment=//p' "$work/info.txt")
[[ "$environment" != production || "$from" == production ]] ||
  die "A $from backup must not replace production data."
echo "Restoring: $(tr '\n' ' ' <"$work/info.txt")"

compose up --detach --wait postgres redis || die "The database or Redis did not start."

# 1. Load the database beside the current one. A failure here changes nothing.
query postgres 'DROP DATABASE IF EXISTS dynasty_restore WITH (FORCE)'
query postgres 'CREATE DATABASE dynasty_restore TEMPLATE template0'
in_database pg_restore -U dynasty -d dynasty_restore --exit-on-error --single-transaction \
  <"$work/database.dump" || die "The database could not be restored. The current data is unchanged."
query dynasty_restore 'SELECT name FROM schema_migrations ORDER BY name' >"$work/restored.txt"
diff "$work/migrations.txt" "$work/restored.txt" >&2 ||
  die "The restored database does not match the backup. The current data is unchanged."

# 2. Stop the application and swap.
running=()
for service in api worker restaurant admin proxy; do
  if [[ -n $(compose ps --status running --quiet "$service") ]]; then running+=("$service"); fi
done
if [[ ${#running[@]} -gt 0 ]]; then compose stop "${running[@]}"; fi

stamp=$(date -u +%Y%m%dt%H%M%Sz)
kept_database="dynasty_before_restore_$stamp"
kept_files="$root/backups/before-restore-files-$stamp.tar"
status=0
in_files tar -C /files --numeric-owner -cf - . </dev/null >"$kept_files" ||
  status=$?
[[ $status -le 1 ]] || die "The current files could not be saved first. The application is stopped."

query postgres "SELECT pg_terminate_backend(pid) FROM pg_stat_activity
  WHERE datname IN ('dynasty_metro', 'dynasty_restore') AND pid <> pg_backend_pid()" >/dev/null
# Both renames or neither.
in_database psql -U dynasty -d postgres -v ON_ERROR_STOP=1 --quiet <<SQL || die "The databases could not be swapped. The application is stopped."
BEGIN;
ALTER DATABASE dynasty_metro RENAME TO $kept_database;
ALTER DATABASE dynasty_restore RENAME TO dynasty_metro;
COMMIT;
SQL

echo "Restoring the uploaded files"
in_files find /files -mindepth 1 -delete </dev/null
in_files tar -C /files --numeric-owner -xpf - <"$work/files.tar" ||
  die "The files could not be restored. The application is stopped; run the restore again."

# Queued jobs belong to the data that was just replaced. Unsent events are still in the database.
compose exec -T redis redis-cli FLUSHALL </dev/null >/dev/null

# 3. An older backup gets the newer database changes, then the application starts again.
compose run --rm -T migrate </dev/null || die "The database update failed. The application is stopped."
if [[ ${#running[@]} -gt 0 ]]; then
  compose up --detach --wait --wait-timeout "${WAIT_SECONDS:-180}" "${running[@]}" ||
    die "Data is restored, but the application did not start."
fi
echo "Restore finished. Kept: database $kept_database and $kept_files"
