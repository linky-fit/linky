#!/usr/bin/env bash
set -euo pipefail
[[ $# -ge 2 && $# -le 3 ]] || { echo "Usage: [CHANGELOG=<path>] $0 <version-or-tag> <output-path> [locale]" >&2; exit 1; }

version="${1#*v}" output_path="$2" locale="${3:-}"
root_dir="$(cd "$(dirname "$0")/.." && pwd)"
changelog="${CHANGELOG:-$root_dir/apps/linky/CHANGELOG.md}"
[[ -f "$changelog" ]] || { echo "Missing changelog: $changelog" >&2; exit 1; }
mkdir -p "$(dirname "$output_path")"

awk -v v="$version" -v loc="$locale" '
  BEGIN { vh = "## [" v "]"; lh = "### " loc }
  index($0, vh) == 1 { iv = 1; next }
  iv && /^## \[/ { exit }
  iv && loc == "" { print; next }
  iv && loc != "" && $0 == lh { il = 1; next }
  il && /^### / { exit }
  il { print }
  END { if (!iv) exit 2; if (loc != "" && !il) exit 3 }
' "$changelog" > "$output_path" || { echo "Missing release notes for version $version${locale:+ and locale $locale}" >&2; exit 1; }

[[ -s "$output_path" ]] || { echo "Release notes for version $version${locale:+ and locale $locale} are empty" >&2; exit 1; }
if [[ -n "$locale" ]]; then
  chars="$(wc -m < "$output_path" | tr -d '[:space:]')"
  ((chars <= 500)) || { echo "Release notes for $version and $locale exceed the Google Play limit: $chars/500 characters" >&2; exit 1; }
fi
