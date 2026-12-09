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

# `podman compose` prefers docker-compose over podman-compose when both are
# installed, and docker-compose needs the Podman API socket running. Call
# podman-compose directly when it's available so no socket is needed.
if [ "$engine" = podman ] && command -v podman-compose >/dev/null 2>&1; then
  exec podman-compose "$@"
fi

exec "$engine" compose "$@"
