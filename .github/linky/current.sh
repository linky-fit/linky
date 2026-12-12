#!/usr/bin/env bash
set -euo pipefail

# A delayed run or retry must never replace a newer release.
latest=$(gh api "repos/$GITHUB_REPOSITORY/releases/latest" --jq .tag_name)
target=$(gh api "repos/$GITHUB_REPOSITORY/git/ref/tags/$RELEASE_TAG" --jq .object.sha)
if [[ "$latest" != "$RELEASE_TAG" || "$target" != "$RELEASE_SHA" ]]; then
  echo "Refusing to publish $RELEASE_TAG at $RELEASE_SHA. Latest release is $latest, tag points at $target." >&2
  exit 1
fi
