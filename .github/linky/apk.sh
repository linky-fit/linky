#!/usr/bin/env bash
set -euo pipefail

build="$RUNNER_TEMP/android.json"
url=$(jq -er '.[0].artifacts.buildArtifactsUrl | select(startswith("https://"))' "$build")
archive="$RUNNER_TEMP/artifacts"
curl -fsSL --proto '=https' "$url" -o "$archive"
mkdir -p dist
bun .github/linky/apk.ts "$archive" dist/linky.apk
tools=$(find "$ANDROID_HOME/build-tools" -mindepth 1 -maxdepth 1 -type d | sort -V | tail -1)
cert=b25bff918aff29a75134c00fdd2583704456dd0cf70998d62551477b73f00793
"$tools/apksigner" verify --print-certs dist/linky.apk > "$RUNNER_TEMP/cert"
grep -Eq "certificate SHA-256 digest: $cert$" "$RUNNER_TEMP/cert"
"$tools/aapt" dump badging dist/linky.apk > "$RUNNER_TEMP/badging"
number=$(jq -r '.[0].appBuildVersion' "$build")
grep -Fq "package: name='fit.linky.app' versionCode='$number' versionName='${RELEASE_TAG#linky-v}'" "$RUNNER_TEMP/badging"
