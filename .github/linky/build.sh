#!/usr/bin/env bash
set -euo pipefail

platform=$1
version=${RELEASE_TAG#linky-v}
cd apps/linky
build="$RUNNER_TEMP/$platform.json"

# Retry the same commit without allocating another build number.
eas build:list --non-interactive --json -p "$platform" --build-profile production \
  --status finished --git-commit-hash "$RELEASE_SHA" --app-version "$version" --limit 1 > "$build"
if jq -e 'length == 0' "$build" >/dev/null; then
  eas build --non-interactive --wait --json --profile production -p "$platform" > "$build"
fi
jq -e --arg sha "$RELEASE_SHA" --arg version "$version" --arg platform "$platform" '
  length == 1 and (.[0] |
    .status == "FINISHED" and .gitCommitHash == $sha and .appVersion == $version and
    .appIdentifier == "fit.linky.app" and .platform == ($platform | ascii_upcase) and
    .buildProfile == "production" and .distribution == "STORE" and
    (.id | test("^[0-9a-f-]{36}$")) and (.appBuildVersion | test("^[0-9]+$")))
' "$build" >/dev/null || { echo "Unexpected EAS build for $RELEASE_TAG" >&2; exit 1; }
jq -r '.[0] | "id=\(.id)\nnumber=\(.appBuildVersion)"' "$build" >> "$GITHUB_OUTPUT"
