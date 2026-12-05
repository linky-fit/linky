#!/usr/bin/env bash
# Checks the module's iOS BeaconCodec on the host: the shared beacon vectors, and the same packets as the Capacitor shell's codec.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/../../../../.." && pwd)"
MODULE_CODEC="$SCRIPT_DIR/../ios/BeaconCodec.swift"
SHELL_CODEC="$REPO_ROOT/apps/native-shell/ios/App/App/BeaconCodec.swift"
OUT_DIR="$(mktemp -d)"
trap 'rm -rf "$OUT_DIR"' EXIT

compile() {
  xcrun swiftc -parse-as-library -O "$1" "$2" -o "$3"
}

compile "$MODULE_CODEC" "$SCRIPT_DIR/checkBeaconVectors.swift" "$OUT_DIR/vectors"
"$OUT_DIR/vectors" "$REPO_ROOT/packages/linky-core/src/lib/beaconVectors.json"

compile "$MODULE_CODEC" "$SCRIPT_DIR/printBeaconPayloads.swift" "$OUT_DIR/module"
compile "$SHELL_CODEC" "$SCRIPT_DIR/printBeaconPayloads.swift" "$OUT_DIR/shell"
"$OUT_DIR/module" > "$OUT_DIR/module.txt"
"$OUT_DIR/shell" > "$OUT_DIR/shell.txt"
diff "$OUT_DIR/shell.txt" "$OUT_DIR/module.txt"
echo "BeaconCodec: $(($(wc -l < "$OUT_DIR/module.txt") - 1)) packets match the Capacitor shell byte for byte"
