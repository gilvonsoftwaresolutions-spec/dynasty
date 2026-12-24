#!/usr/bin/env bash
# Builds the images for one tagged release.
# Usage: IMAGE_PREFIX=ghcr.io/owner/repo API_DOMAIN=api.example.com \
#          deploy/build.sh <staging|production> <tag> [all|web]
# "web" builds only the two websites (production reuses the backend image tested on staging).
# Set PUSH=1 to upload the images to the registry.
set -euo pipefail
here=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
# shellcheck source=deploy/lib.sh
. "$here/lib.sh"

[[ $# -ge 2 ]] || die "Usage: deploy/build.sh <staging|production> <tag> [all|web]"
environment=$1 tag=$2 what=${3:-all}
check_environment "$environment"
check_tag "$tag"
check_image_prefix "${IMAGE_PREFIX:-}"
[[ -n "${API_DOMAIN:-}" ]] || die "API_DOMAIN is not set."
[[ "$what" == all || "$what" == web ]] || die "Third argument must be all or web."

build() { # target image [extra docker build options]
  local target=$1 image=$2
  shift 2
  docker build --file "$here/Dockerfile" --target "$target" --tag "$image" "$@" "$here/.."
  if [[ "${PUSH:-}" == 1 ]]; then docker push "$image"; fi
}

if [[ "$what" == all ]]; then
  build backend "$IMAGE_PREFIX/backend:$tag"
fi
# The API address is built into a website, so each environment has its own website images.
for site in restaurant admin; do
  build "$site" "$IMAGE_PREFIX/$site:$tag-$environment" \
    --build-arg "NEXT_PUBLIC_API_URL=https://$API_DOMAIN/api/v1"
done
