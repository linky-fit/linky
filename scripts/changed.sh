#!/usr/bin/env bash
# Runs workspace scripts only where this branch changed something, scoped like CI:
# a change outside apps/ reaches every workspace, a change to an app reaches it and the apps importing it.
#   bun run check-changed   typecheck, eslint, prettier
#   bun run test-changed    unit tests
set -euo pipefail

cd "$(git rev-parse --show-toplevel)"
base=$(git merge-base origin/main HEAD)
changed=$({ git diff --name-only "$base"; git ls-files --others --exclude-standard; } | sort -u)

if grep -qv '^apps/' <<< "$changed"; then
  scope=(--workspaces)
else
  scope=()
  for app in $(cut -d/ -f2 <<< "$changed" | sort -u); do
    [[ -f "apps/$app/package.json" ]] || continue
    name=$(bun -p "require('./apps/$app/package.json').name")
    for manifest in $(grep -l "\"$name\"" apps/*/package.json); do
      scope+=(--filter "./$(dirname "$manifest")")
    done
  done
fi

if [[ ${#scope[@]} -eq 0 ]]; then
  echo "Scope: none"
  exit 0
fi

echo "Scope: ${scope[*]}"
# Vitest takes a worker per core in every workspace at once, which starves other checkouts on the machine.
export VITEST_MAX_WORKERS=${VITEST_MAX_WORKERS:-6}
for script in "$@"; do
  # Files unchanged since the last run are skipped. CI runs check-code without a cache.
  case $script in
    eslint) cache=(--cache --cache-strategy content --cache-location node_modules/.cache/eslint/) ;;
    prettier) cache=(--cache) ;;
    *) cache=() ;;
  esac
  bun run "${scope[@]}" --if-present "$script" ${cache[@]+"${cache[@]}"}
done
