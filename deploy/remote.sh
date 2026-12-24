#!/usr/bin/env bash
# Runs on the server (deploy.sh copies it there). Starts one release:
# download images, update the database, start, check. Goes back to the last version if it fails.
# Usage: remote.sh <staging|production> <tag> <image-prefix>
set -euo pipefail
release_dir=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
# shellcheck source=deploy/lib.sh
. "$release_dir/lib.sh"

root=${DEPLOY_ROOT:-/opt/dynasty-metro}
[[ $# -eq 3 ]] || die "Usage: remote.sh <staging|production> <tag> <image-prefix>"
environment=$1 tag=$2 prefix=$3
check_environment "$environment"
check_tag "$tag"
check_image_prefix "$prefix"

env_file="$root/.env"
[[ -f "$env_file" ]] || die "$env_file is missing. Run server-setup.sh on this server first."
grep -qx "APP_ENV=$environment" "$env_file" ||
  die "This server is not the $environment server (see APP_ENV in $env_file)."

# Only one deployment at a time.
exec 9>"$root/deploy.lock"
flock -n 9 || die "Another deployment is running."

compose() { # release-folder tag prefix arguments...
  local dir=$1
  TAG=$2 IMAGE_PREFIX=$3 docker compose --project-directory "$dir" \
    --env-file "$env_file" --file "$dir/compose.yml" "${@:4}"
}

# True only if every long-running service is up and none has restarted.
all_running() { # release-folder tag prefix
  local service id state
  for service in postgres redis api worker restaurant admin proxy; do
    id=$(compose "$@" ps --quiet "$service") || return 1
    [[ -n "$id" ]] || { echo "$service is not running" >&2; return 1; }
    state=$(docker inspect --format '{{.State.Status}} {{.RestartCount}}' "$id") || return 1
    [[ "$state" == "running 0" ]] || { echo "$service is unhealthy ($state)" >&2; return 1; }
  done
}

start() { # release-folder tag prefix
  compose "$@" up --detach --wait --wait-timeout "${WAIT_SECONDS:-180}" --remove-orphans &&
    sleep "${SETTLE_SECONDS:-15}" && # a worker that crashes at start-up shows within this time
    all_running "$@"
}

previous_tag='' previous_prefix=''
if [[ -f "$root/current" ]]; then
  read -r previous_tag previous_prefix <"$root/current"
fi

echo "Deploying $tag to $environment (running now: ${previous_tag:-nothing})"
compose "$release_dir" "$tag" "$prefix" config --quiet
compose "$release_dir" "$tag" "$prefix" --profile tools pull --quiet ${PULL_POLICY:+--policy "$PULL_POLICY"}

# Nothing that is running changes until the database update has succeeded.
compose "$release_dir" "$tag" "$prefix" up --detach --wait postgres redis ||
  die "The database or Redis did not start."
compose "$release_dir" "$tag" "$prefix" run --rm -T migrate </dev/null ||
  die "The database update failed. The running version was not replaced."

if ! start "$release_dir" "$tag" "$prefix"; then
  echo "The new version did not start. Its last log lines:" >&2
  compose "$release_dir" "$tag" "$prefix" logs --tail 40 api worker restaurant admin proxy >&2 || true
  if [[ -n "$previous_tag" && "$previous_tag" != "$tag" ]]; then
    echo "Going back to $previous_tag (database changes are not undone)." >&2
    start "$root/releases/$previous_tag" "$previous_tag" "$previous_prefix" ||
      die "Going back to $previous_tag also failed. The server needs attention now."
    die "$tag failed. $previous_tag is running again."
  fi
  die "$tag failed and there is no other version to go back to."
fi

printf '%s %s\n' "$tag" "$prefix" >"$root/current"
# The daily backup timer (server-setup.sh) runs the scripts from here.
if [[ -f "$release_dir/backup.sh" ]]; then
  mkdir -p "$root/bin"
  cp "$release_dir"/{backup.sh,restore.sh,backup-lib.sh,lib.sh} "$root/bin/"
fi
printf '%s %s %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$tag" "$prefix" >>"$root/history"
echo "Deployed $tag to $environment."
