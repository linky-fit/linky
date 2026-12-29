#!/usr/bin/env bash
# Run scripts in changed workspaces and everything that depends on them.
#   bun run check-changed   typecheck, eslint, prettier
#   bun run test-changed    unit tests
set -euo pipefail

cd "$(git rev-parse --show-toplevel)"
base=$(git merge-base origin/main HEAD)
changed=$({ git diff --no-renames --name-only "$base"; git ls-files --others --exclude-standard; } | sort -u)

# Repository docs and agent instructions reach no workspace.
changed=$(grep -vE '^(docs|\.agents|\.claude)/|^[^/]+\.md$' <<< "$changed" || true)

scope=()
# packages/config/repo.test.js checks every workspace manifest against the Dockerfiles.
if grep -qvE '^(apps/|packages/|$)' <<< "$changed" ||
  grep -qE '^(apps|packages)/[^/]+/(package\.json|Dockerfile)$' <<< "$changed"; then
  scope=(--workspaces)
else
  reached=$(grep -oE '^(apps|packages)/[^/]+' <<< "$changed" | sort -u || true)
  # Add the workspaces that depend on a reached one until none is new. A manifest also matches its own name.
  while
    before=$reached
    reached=$(for dir in $before; do
      [[ -f "$dir/package.json" ]] || continue
      name=$(bun -p 'require("./" + process.argv[1] + "/package.json").name' "$dir")
      grep -Fl "\"$name\"" apps/*/package.json packages/*/package.json | xargs -n1 dirname
    done | sort -u)
    [[ $reached != "$before" ]]
  do :; done
  for dir in $reached; do scope+=(--filter "./$dir"); done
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
