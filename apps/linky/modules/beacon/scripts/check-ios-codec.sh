#!/usr/bin/env bash
# Checks the module's iOS BeaconCodec on the host: the shared beacon vectors, and the GATT packets the Capacitor
# shell's codec built, which phones still running that shell read; SHELL_DIGEST was taken from that codec's output.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/../../../../.." && pwd)"
MODULE_CODEC="$SCRIPT_DIR/../ios/BeaconCodec.swift"
SHELL_DIGEST=f664f4d0d3caf039fb1094b7a8bbe49d40044a3318ae1db95b0d804e26c50f53
OUT_DIR="$(mktemp -d)"
trap 'rm -rf "$OUT_DIR"' EXIT

compile() {
  xcrun swiftc -parse-as-library -O "$1" "$2" -o "$3"
}

compile "$MODULE_CODEC" "$SCRIPT_DIR/checkBeaconVectors.swift" "$OUT_DIR/vectors"
"$OUT_DIR/vectors" "$REPO_ROOT/packages/linky-core/src/lib/beaconVectors.json"

compile "$MODULE_CODEC" "$SCRIPT_DIR/printBeaconPayloads.swift" "$OUT_DIR/module"
"$OUT_DIR/module" > "$OUT_DIR/module.txt"
digest=$(shasum -a 256 < "$OUT_DIR/module.txt" | cut -d' ' -f1)
if [[ "$digest" != "$SHELL_DIGEST" ]]; then
  echo "BeaconCodec: the packets differ from the Capacitor shell's ($digest)" >&2
  exit 1
fi
echo "BeaconCodec: $(($(wc -l < "$OUT_DIR/module.txt") - 1)) packets match the Capacitor shell byte for byte"
