#!/usr/bin/env bash
# Builds the Vite web build of a Linky release up to linky-v26.12.1 for the e2e stack's endpoints and copies
# its files into a directory, for the specs that run a released build before this one on one origin.
#   scripts/release-web-build.sh <tag> <dir>
# The endpoints follow the LINKY_E2E_*_PORT variables `bun run e2e` sets, or the stack's defaults without them.
# LINKY_RELEASE_BUILD_ARGS adds docker buildx arguments, such as a build cache.
set -euo pipefail

tag=$1
out=$2
root=$(git rev-parse --show-toplevel)
image="linky-release-web:$tag"

git -C "$root" rev-parse -q --verify "refs/tags/$tag" >/dev/null ||
  git -C "$root" fetch --no-tags --depth=1 origin "refs/tags/$tag:refs/tags/$tag"

# shellcheck disable=SC2086 # LINKY_RELEASE_BUILD_ARGS holds several arguments.
git -C "$root" archive "$tag" | docker buildx build --load -t "$image" -f docker/linky-app/Dockerfile \
  ${LINKY_RELEASE_BUILD_ARGS:-} \
  --build-arg VITE_ALLOW_INSECURE_LOCALHOST_RELAYS=1 \
  --build-arg "VITE_NOSTR_RELAYS=ws://localhost:${LINKY_E2E_NOSTR_PORT:-7777}" \
  --build-arg "VITE_EVOLU_SERVER_URLS=ws://localhost:${LINKY_E2E_EVOLU_PORT:-4001}" \
  --build-arg "VITE_MAIN_MINT_URL=http://localhost:${LINKY_E2E_MINT_PORT:-3338}" \
  --build-arg "VITE_NPUB_CASH_SERVER_URL=http://localhost:${LINKY_E2E_NPUBCASH_PORT:-3400}" \
  --build-arg VITE_NPUB_CASH_UPSTREAM_URL= \
  --build-arg VITE_PUSH_SERVER_URL=http://localhost:8787 \
  -

rm -rf "$out"
mkdir -p "$out"
container=$(docker create "$image")
docker cp "$container":/usr/share/nginx/html/. "$out"
docker rm "$container" >/dev/null
echo "$tag: web build in $out"
