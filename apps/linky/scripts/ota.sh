#!/usr/bin/env bash
# Publishes this checkout to the phones of a build profile over the air through ota.linky.fit, or rolls them
# back to the bundle built into the app. Each update and rollback is signed here with keys/private-key.pem.
#   EOO_TOKEN=<API token of the Linky app> bun run ota publish|rollback production|nightly [eoas flags, e.g. -m "<message>"]
# Needs eoas from github.com/kaladivo/xprem (the npm one has no --private-key-path) and `eas login`:
# the bundle takes its variables from the EAS production environment, as both build profiles do.
set -euo pipefail
cd "$(dirname "$0")/.."

usage="usage: bun run ota publish|rollback production|nightly [eoas flags]"
command=${1:-}
target=${2:-}
[[ $command == publish || $command == rollback ]] || { echo "$usage" >&2; exit 1; }
[[ $target == production || $target == nightly ]] || { echo "$usage" >&2; exit 1; }
shift 2
: "${EOO_TOKEN:?set EOO_TOKEN to an API token of the Linky app on ota.linky.fit}"

flags=""
[[ $# -eq 0 ]] || flags=$(printf ' %q' "$@")
# The variables the target's build profile in eas.json sets, so the runtime matches its fingerprint.
profile_env="RELEASE_CHANNEL=$target"
[[ $target == nightly ]] || profile_env="APP_VARIANT=production $profile_env"
eas env:exec production --non-interactive \
  "$profile_env eoas $command --branch $target --private-key-path keys/private-key.pem$flags"
