#!/usr/bin/env bash
# Restore rehearsal (task 327) with real PostgreSQL: makes test data, backs it up, destroys the
# whole environment, restores into a new empty one and compares. Never touches staging or
# production: it uses its own Docker project "dynasty-metro-rehearsal".
# Needs: Docker with Compose, gpg, rclone, openssl. Run by CI, or by hand: bash deploy/rehearse-restore.sh
set -euo pipefail
here=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
# shellcheck source=deploy/lib.sh
. "$here/lib.sh"
for tool in docker gpg rclone openssl; do command -v "$tool" >/dev/null || die "$tool is not installed."; done
[[ -z $(docker volume ls --quiet --filter name=dynasty-metro-rehearsal_) ]] ||
  die "Volumes of an earlier rehearsal exist. Remove them: docker volume ls"

tag=v0.0.0 prefix=local/dm
tmp=$(mktemp -d)
mkdir -m 700 "$tmp/gnupg"
export GNUPGHOME="$tmp/gnupg"
# Exported settings win over the settings file in Compose, so this decides the project name.
export APP_ENV=rehearsal
unset POSTGRES_PASSWORD REDIS_PASSWORD FILE_URL_SECRET AUTH_TOKEN_SECRET MFA_SECRET_KEY TAG IMAGE_PREFIX

new_server() { # name. Every "server" gets new passwords, as a really new one would.
  root="$tmp/$1"
  env_file="$root/.env"
  mkdir -p "$root/releases/$tag"
  cp "$here/compose.yml" "$here/Caddyfile" "$root/releases/$tag/"
  printf '%s %s\n' "$tag" "$prefix" >"$root/current"
  cat >"$env_file" <<SETTINGS
APP_ENV=rehearsal
API_DOMAIN=api.invalid
RESTAURANT_DOMAIN=restaurant.invalid
ADMIN_DOMAIN=admin.invalid
POSTGRES_PASSWORD=$(openssl rand -hex 24)
REDIS_PASSWORD=$(openssl rand -hex 24)
FILE_URL_SECRET=$(openssl rand -hex 32)
AUTH_TOKEN_SECRET=$(openssl rand -hex 32)
MFA_SECRET_KEY=$(openssl rand -hex 32)
BACKUP_REMOTE=$tmp/offsite
BACKUP_KEEP_DAYS=14
SETTINGS
  release_dir="$root/releases/$tag"
}

DEPLOY_ROOT="$tmp/first"
# shellcheck source=deploy/backup-lib.sh
. "$here/backup-lib.sh"
new_server first
cleanup() {
  compose --profile tools down --volumes --remove-orphans >/dev/null 2>&1 || true
  gpgconf --kill gpg-agent || true
  rm -rf "$tmp"
}
trap cleanup EXIT

fingerprint() {
  # Every row of every public table, plus one PostGIS calculation.
  local table
  for table in $(query dynasty_metro "SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY 1"); do
    echo "$table $(query dynasty_metro "SELECT count(*), md5(coalesce(string_agg(t::text, ',' ORDER BY t::text), '')) FROM \"$table\" t")"
  done
  query dynasty_metro "SELECT ST_AsText(place::geometry), round(ST_Distance(place, ST_MakePoint(36.8, -1.3)::geography)) FROM rehearsal_places"
  in_files sh -c 'cd /files && find . -type f -exec sha256sum {} + | sort -k 2; stat -c "%u:%g %n" . proof/photo.bin' </dev/null
}

echo "== Build the backend image and make test data"
docker build --quiet --file "$here/Dockerfile" --target backend --tag "$prefix/backend:$tag" "$here/.." >/dev/null
compose up --detach --wait postgres redis
compose run --rm -T migrate </dev/null
in_database psql -U dynasty -d dynasty_metro -v ON_ERROR_STOP=1 --quiet <<'SQL'
CREATE TABLE rehearsal_places (id int PRIMARY KEY, name text, place geography(Point, 4326));
CREATE INDEX rehearsal_places_place ON rehearsal_places USING gist (place);
INSERT INTO rehearsal_places VALUES (1, 'Test place ’ é', ST_MakePoint(36.8219, -1.2921));
INSERT INTO outbox_events (id, type, version, occurred_at, payload)
  VALUES (gen_random_uuid(), 'rehearsal.test', 1, now(), '{"n": 1}');
SQL
in_files sh -c 'mkdir -p /files/proof && head -c 200000 /dev/urandom >/files/proof/photo.bin &&
  echo "test file" >"/files/name with space.txt" && chown -R 1000:1000 /files' </dev/null
fingerprint >"$tmp/before.txt"

echo "== Back up"
gpg --batch --quiet --passphrase '' --quick-generate-key rehearsal@example.invalid rsa3072 encr never
gpg --armor --export rehearsal@example.invalid >"$root/backup-public-key.asc"
DEPLOY_ROOT="$root" bash "$here/backup.sh"

echo "== Destroy the environment, then restore into a new empty one"
compose --profile tools down --volumes
rm -rf "$root"
started=$(date +%s)
new_server second
compose up --detach --wait postgres redis
compose run --rm -T migrate </dev/null
gpg --batch --quiet --output "$tmp/backup.tar" --decrypt "$tmp"/offsite/dynasty-rehearsal-*.tar.gpg
DEPLOY_ROOT="$root" bash "$here/restore.sh" "$tmp/backup.tar" --replace-data rehearsal
seconds=$(($(date +%s) - started))

fingerprint >"$tmp/after.txt"
diff -u "$tmp/before.txt" "$tmp/after.txt" || die "REHEARSAL FAILED: the restored data differs."
cat "$tmp/after.txt"
echo "REHEARSAL PASSED: database and files match. New environment to restored data: ${seconds}s."
