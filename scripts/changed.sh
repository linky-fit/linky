#!/usr/bin/env bash
# Runs workspace scripts scoped like CI (outside apps/ -> all workspaces; apps/<x> -> dependents).
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"
changed=$({ git diff --name-only "$(git merge-base origin/main HEAD)"; git ls-files --others --exclude-standard; } | sort -u)

if grep -qv '^apps/' <<< "$changed"; then
  scope=(--workspaces)
else
  scope=()
  for app in $(cut -d/ -f2 <<< "$changed" | sort -u); do
    [[ -f "apps/$app/package.json" ]] || continue
    name=$(bun -p "require('./apps/$app/package.json').name")
    for m in $(grep -l "\"$name\"" apps/*/package.json); do scope+=(--filter "./$(dirname "$m")"); done
  done
fi
[[ ${#scope[@]} -gt 0 ]] || { echo "Scope: none"; exit 0; }
echo "Scope: ${scope[*]}"
for s in "$@"; do bun run "${scope[@]}" --if-present "$s"; done
