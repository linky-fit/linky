#!/usr/bin/env bash
# Runs Playwright against a per-checkout Docker stack (bun run e2e [site|down|release <tag> <dir>|<args>]).
set -euo pipefail
root=$(git rev-parse --show-toplevel)
name=$(basename "$root" | tr '[:upper:]' '[:lower:]' | tr -c 'a-z0-9_\n-' '-')
slot=${LINKY_E2E_SLOT:-$(($(printf %s "$root" | cksum | cut -d' ' -f1) % 100 + 1))}
port=$((20000 + slot * 10))

export COMPOSE_PROJECT_NAME="$name-e2e" LINKY_E2E_WEB_IMAGE="linky-web:$name" \
  LINKY_E2E_WEB_PORT=$port LINKY_E2E_NOSTR_PORT=$((port + 1)) LINKY_E2E_EVOLU_PORT=$((port + 2)) \
  LINKY_E2E_EVOLU_QUOTA_PORT=$((port + 3)) LINKY_E2E_MINT_PORT=$((port + 4)) \
  LINKY_E2E_TARGET_MINT_PORT=$((port + 5)) LINKY_E2E_SITE_PORT=$((port + 6)) \
  LINKY_E2E_NPUBCASH_PORT=$((port + 7)) \
  LINKSHU_MINT_URL="http://localhost:$((port + 4))" \
  LINKSHU_TARGET_MINT_URL="http://localhost:$((port + 5))"

compose=(docker compose -f "$root/docker-compose.dev.yml" --profile e2e)
case "${1-}" in
  down) exec "${compose[@]}" down --volumes ;;
  release) shift && exec "$root/scripts/release-web-build.sh" "$@" ;;
  site) shift && app=linky-site ;;
  *) app=linky ;;
esac
"${compose[@]}" up -d --build --wait
cd "$root/apps/$app"
exec bunx playwright test "$@"
