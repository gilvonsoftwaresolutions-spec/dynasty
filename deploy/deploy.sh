#!/usr/bin/env bash
# Sends a release to a server over SSH and starts it. Run from a checkout of that tag.
# Usage: deploy/deploy.sh <staging|production> <tag>
# Needs: DEPLOY_HOST, IMAGE_PREFIX. The images must already be in the registry (deploy/build.sh).
# Optional: DEPLOY_USER (deploy), DEPLOY_PORT (22), DEPLOY_ROOT (/opt/dynasty-metro),
#   REGISTRY_USER + REGISTRY_TOKEN (private images), PUBLIC_API_URL (checked from here afterwards).
# To go back to an older version, deploy its tag again.
set -euo pipefail
here=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
# shellcheck source=deploy/lib.sh
. "$here/lib.sh"

[[ $# -eq 2 ]] || die "Usage: deploy/deploy.sh <staging|production> <tag>"
environment=$1 tag=$2
check_environment "$environment"
check_tag "$tag"
check_image_prefix "${IMAGE_PREFIX:-}"
[[ -n "${DEPLOY_HOST:-}" ]] || die "DEPLOY_HOST is not set."
root=${DEPLOY_ROOT:-/opt/dynasty-metro}
[[ "$root" =~ ^/[A-Za-z0-9._/-]+$ ]] || die "DEPLOY_ROOT must be a simple absolute path."

target="${DEPLOY_USER:-deploy}@$DEPLOY_HOST"
release="$root/releases/$tag"
# The server's key must already be known (known_hosts). It is never accepted blindly.
# SSH_OPTIONS holds extra ssh options, for example "-i /path/to/key".
read -r -a extra <<<"${SSH_OPTIONS:-}"
ssh_options=(-o BatchMode=yes -o StrictHostKeyChecking=yes -o "Port=${DEPLOY_PORT:-22}" "${extra[@]}")
# Commands are meant to be filled in here, before they are sent.
# shellcheck disable=SC2029
remote() { ssh "${ssh_options[@]}" "$target" "$@"; }

echo "Copying the $tag deployment files to $DEPLOY_HOST"
remote "mkdir -p '$release'"
scp -q "${ssh_options[@]}" "$here/compose.yml" "$here/Caddyfile" "$here/lib.sh" "$here/remote.sh" \
  "$here/backup.sh" "$here/restore.sh" "$here/backup-lib.sh" \
  "$target:$release/"

if [[ -n "${REGISTRY_TOKEN:-}" ]]; then
  registry=${IMAGE_PREFIX%%/*}
  # The token travels on standard input, so it is not visible in any process list.
  printf '%s' "$REGISTRY_TOKEN" |
    remote "docker login '$registry' --username '${REGISTRY_USER:?}' --password-stdin"
  trap 'remote "docker logout $registry" >/dev/null || true' EXIT
fi

remote "DEPLOY_ROOT='$root' PULL_POLICY='${PULL_POLICY:-}' bash '$release/remote.sh' '$environment' '$tag' '$IMAGE_PREFIX'"

if [[ -n "${PUBLIC_API_URL:-}" ]]; then
  echo "Checking $PUBLIC_API_URL/health from outside"
  read -r -a curl_extra <<<"${CURL_OPTIONS:-}"
  curl --fail --silent --show-error --retry 20 --retry-delay 6 --retry-all-errors \
    --max-time 10 "${curl_extra[@]}" "$PUBLIC_API_URL/health" ||
    die "The server started $tag, but its public address does not answer (check DNS, firewall, certificate)."
  echo
fi
