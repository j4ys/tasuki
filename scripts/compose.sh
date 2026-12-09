#!/bin/sh
# Runs `<engine> compose <args>` for the local dev stack in compose.yaml.
#
# Uses Podman when it's installed, otherwise Docker. Force one with
# CONTAINER_ENGINE=podman or CONTAINER_ENGINE=docker.
set -eu

cd "$(dirname "$0")/.."

engine="${CONTAINER_ENGINE:-}"
if [ -z "$engine" ]; then
  if command -v podman >/dev/null 2>&1; then
    engine=podman
  elif command -v docker >/dev/null 2>&1; then
    engine=docker
  else
    echo "error: neither podman nor docker is installed" >&2
    exit 1
  fi
fi

case "$engine" in
  podman | docker) ;;
  *)
    echo "error: CONTAINER_ENGINE must be 'podman' or 'docker' (got '$engine')" >&2
    exit 1
    ;;
esac

exec "$engine" compose "$@"
