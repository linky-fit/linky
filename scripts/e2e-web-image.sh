#!/usr/bin/env bash
# Builds the linky-web image of docker-compose.dev.yml from an export made on this machine instead of in the image,
# so CI keeps Metro's cache (/tmp/metro-cache) between runs: 5 s instead of a minute and a half.
# For CI only: Metro's cache does not notice a changed EXPO_PUBLIC_* value, which checkouts sharing a machine have.
set -euo pipefail

cd "$(git rev-parse --show-toplevel)"
endpoints=$(docker compose -f docker-compose.dev.yml --profile e2e config --format json |
  jq -r '.services["linky-web"].build.args | to_entries[] | "\(.key)=\(.value)"')
while IFS= read -r variable; do
  export "${variable?}"
done <<<"$endpoints"

(cd apps/linky && bun run build:e2e)
docker buildx bake -f docker-compose.dev.yml --set linky-web.contexts.dist=apps/linky/dist --load linky-web
