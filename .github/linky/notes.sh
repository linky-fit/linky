#!/usr/bin/env bash
set -euo pipefail

tag=$1
out=$2
version=$(jq -er .version apps/linky/package.json)
locked=$(awk '/^    "apps\/linky": \{/ {app=1} app && /"version":/ {print $2; exit}' bun.lock | tr -d '",')
if [[ ! "$version" =~ ^[0-9]{2}\.([1-9]|1[0-2])\.[1-9][0-9]*$ || "$version" != "$locked" || "$tag" != "linky-v$version" ]]; then
  echo "Expected the same Linky YY.M.MICRO version in package.json, bun.lock and the release tag." >&2
  exit 1
fi

scripts/extract-release-notes.sh "$tag" "$out/release-notes.md"
if [[ $(awk '/^### / {print $2}' "$out/release-notes.md") != $'en-US\ncs-CZ' ]]; then
  echo "Expected en-US followed by cs-CZ in $tag." >&2
  exit 1
fi
for locale in en-US cs-CZ; do
  scripts/extract-release-notes.sh "$tag" "$out/$locale" "$locale"
  if ! grep -q '[^[:space:]]' "$out/$locale"; then
    echo "Missing $locale release notes in $tag." >&2
    exit 1
  fi
done
