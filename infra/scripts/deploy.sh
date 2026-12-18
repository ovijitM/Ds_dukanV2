#!/usr/bin/env bash
# Deploys the latest published images. GitHub Actions runs this over SSH after
# each image build; it is also safe to run by hand on the VPS.
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/../.."

docker compose pull
# --wait fails the deploy if a container does not become healthy.
if ! docker compose up -d --wait --wait-timeout 180; then
  docker compose ps -a
  exit 1
fi
docker compose ps

# Remove this project's replaced images so they do not fill the disk.
docker image prune -f --filter label=app=dsdukan
