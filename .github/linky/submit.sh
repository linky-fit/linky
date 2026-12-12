#!/usr/bin/env bash
set -euo pipefail

platform=$1
cd apps/linky
if [[ "$platform" == android ]]; then
  jq -e '.submit["play-release"].android | .track == "beta" and .releaseStatus == "draft"' eas.json >/dev/null || {
    echo "Expected an open testing draft in eas.json" >&2
    exit 1
  }
  args=(--profile play-release)
else
  args=(--profile production --what-to-test "$(cat "$RUNNER_TEMP/notes/release-notes.md")")
fi

# A successful upload must survive retries of the downstream publication.
eas submit:list -p "$platform" --status finished --json --limit 50 > "$RUNNER_TEMP/submissions.json"
if jq -e --arg id "$BUILD_ID" --arg platform "$platform" '
    any(.[]; .submittedBuild.id == $id and ($platform == "ios" or .androidConfig.track == "beta"))
  ' "$RUNNER_TEMP/submissions.json" >/dev/null; then
  echo "Already submitted $BUILD_ID"
  exit 0
fi
eas submit --non-interactive --wait -p "$platform" --id "$BUILD_ID" "${args[@]}"
