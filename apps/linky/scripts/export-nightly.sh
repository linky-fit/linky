#!/usr/bin/env bash
set -euo pipefail

export APP_VARIANT=production RELEASE_CHANNEL=production EXPO_NO_DOTENV=1
targets='[]'
for platform in android ios; do
  runtime=$(bun scripts/nightlyRuntime.ts "$platform")
  if [[ -z "$runtime" ]]; then
    echo "$platform skipped at $RELEASE_SHA. Submit a compatible production build first." >> "$GITHUB_STEP_SUMMARY"
    continue
  fi
  out="dist/nightly/$platform"
  node_modules/.bin/expo export --platform "$platform" --output-dir "$out"
  node_modules/.bin/expo config --type public --json > "$out/expoConfig.json"
  targets=$(jq -c --arg platform "$platform" --arg runtime "$runtime" '. + [{$platform, $runtime}]' <<< "$targets")
done
echo "targets=$targets" >> "$GITHUB_OUTPUT"
