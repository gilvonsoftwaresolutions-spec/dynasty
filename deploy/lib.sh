# shellcheck shell=bash
# Shared by the deployment scripts. Source it; do not run it.
die() {
  echo "ERROR: $*" >&2
  exit 1
}

check_environment() {
  case "$1" in
    staging | production) ;;
    *) die "Environment must be staging or production, not '$1'." ;;
  esac
}

# A release is a Git tag such as v1.2.3 or v1.2.3-rc.1.
check_tag() {
  [[ "$1" =~ ^v[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z]+(\.[0-9A-Za-z]+)*)?$ ]] ||
    die "Tag must look like v1.2.3 or v1.2.3-rc.1, not '$1'."
}

check_image_prefix() {
  [[ "$1" =~ ^[a-z0-9]+([._:/-]+[a-z0-9]+)*$ ]] ||
    die "IMAGE_PREFIX must be a lower-case image address such as ghcr.io/owner/dynasty-metro."
}
