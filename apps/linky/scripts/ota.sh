#!/usr/bin/env bash
# Publishes this checkout to production phones over the air through ota.linky.fit, or rolls them back to
# the bundle built into the app. Each update and rollback is signed here with keys/private-key.pem.
#   EOO_TOKEN=<API token of the Linky app> bun run ota publish|rollback [eoas flags, e.g. -m "<message>"]
# Needs eoas from github.com/kaladivo/xprem (the npm one has no --private-key-path) and `eas login`:
# the bundle takes its variables from the EAS production environment, as a production build does.
set -euo pipefail
cd "$(dirname "$0")/.."

command=${1:?usage: bun run ota publish|rollback [eoas flags]}
shift
[[ $command == publish || $command == rollback ]] || {
  echo "unknown command: $command" >&2
  exit 1
}
: "${EOO_TOKEN:?set EOO_TOKEN to an API token of the Linky app on ota.linky.fit}"

flags=""
[[ $# -eq 0 ]] || flags=$(printf ' %q' "$@")
# APP_VARIANT and RELEASE_CHANNEL as the production build profile sets them, so the runtime matches its fingerprint.
eas env:exec production --non-interactive \
  "APP_VARIANT=production RELEASE_CHANNEL=production eoas $command --branch production --private-key-path keys/private-key.pem$flags"
