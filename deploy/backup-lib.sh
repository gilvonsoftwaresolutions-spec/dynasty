# shellcheck shell=bash
# Shared by backup.sh and restore.sh (task 327). Source it after lib.sh; do not run it.

root=${DEPLOY_ROOT:-/opt/dynasty-metro}
env_file="$root/.env"

# One value from the server's settings file. The file is read, never run.
setting() {
  local value
  value=$(sed -n "s/^$1=//p" "$env_file" | tail -n 1)
  value=${value%$'\r'}
  printf '%s' "$value"
}

# Sets environment, tag, prefix and release_dir for the version that is running.
load_server() {
  [[ -f "$env_file" ]] || die "$env_file is missing. Run server-setup.sh on this server first."
  [[ -f "$root/current" ]] || die "Nothing is deployed on this server yet ($root/current is missing)."
  environment=$(setting APP_ENV)
  case "$environment" in
    staging | production | rehearsal) ;;
    *) die "APP_ENV in $env_file must be staging or production." ;;
  esac
  read -r tag prefix <"$root/current"
  release_dir="$root/releases/$tag"
  [[ -f "$release_dir/compose.yml" ]] || die "$release_dir/compose.yml is missing."
}

compose() {
  TAG=$tag IMAGE_PREFIX=$prefix docker compose --project-directory "$release_dir" \
    --env-file "$env_file" --file "$release_dir/compose.yml" "$@"
}

# Runs one command in the PostgreSQL container.
in_database() { compose exec -T postgres "$@"; }

query() { # database sql
  in_database psql -U dynasty -d "$1" -v ON_ERROR_STOP=1 -At -c "$2" </dev/null
}

# A short-lived container that sees the uploaded files under /files.
in_files() { compose run --rm --no-deps -T files "$@"; }
