#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
DEV=dev
usage() { echo "Usage: bun run bitcoin -- init | mine <n> [addr] | send <addr> <btc> | balance | newaddress [type] | import-descriptor <wallet> <desc> | cli <args...>" >&2; }
cli() { docker compose -f docker-compose.dev.yml exec -T bitcoind bitcoin-cli -regtest -rpcuser=linky -rpcpassword=linky "$@"; }
wcli() { local w=$1; shift; cli -rpcwallet="$w" "$@"; }
ensure_wallet() {
  local w=$1; shift; cli listwallets | grep -q "\"$w\"" && return
  cli listwalletdir | grep -q "\"name\": \"$w\"" && cli loadwallet "$w" true >/dev/null || cli createwallet "$w" "$@" >/dev/null
}
dev_wallet() { ensure_wallet "$DEV" false false "" false true true; }
req() { [ $(($# - 1)) -ge "$1" ] || { usage; exit 1; }; }
wait_for_esplora() {
  local h=$1 port=${LINKY_E2E_ESPLORA_PORT:-3002}
  for _ in $(seq 60); do [ "$(curl -s "http://localhost:$port/blocks/tip/height")" = "$h" ] && return; sleep 0.5; done
  echo "electrs on :$port did not reach height $h" >&2; exit 1
}
mine() {
  local blocks=$1 addr=${2:-}; [ -n "$addr" ] || { dev_wallet; addr=$(wcli "$DEV" getnewaddress "" bech32m); }
  cli generatetoaddress "$blocks" "$addr" >/dev/null
  local h; h=$(cli getblockcount); wait_for_esplora "$h"; echo "mined $blocks block(s) to $addr, height $h"
}
import_descriptor() {
  local w=$1 desc=${2%%#*} info csum priv=true
  [[ $desc == */0/\*\) ]] && desc="${desc%/0/\*)}/<0;1>/*)"
  info=$(cli getdescriptorinfo "$desc"); csum=$(sed -n 's/.*"checksum": "\([^"]*\)".*/\1/p' <<<"$info")
  grep -q '"hasprivatekeys": true' <<<"$info" && priv=false
  ensure_wallet "$w" "$priv" true "" false true true
  local r="{\"desc\": \"$desc#$csum\", \"timestamp\": 0"
  grep -q '"isrange": true' <<<"$info" && r+=", \"active\": true, \"range\": [0, 9999]"
  wcli "$w" importdescriptors "[$r}]"
}
sub=${1:-}; shift $(($# > 0 ? 1 : 0))
case "$sub" in
  init) dev_wallet; [ "$(wcli "$DEV" getbalance)" = "0.00000000" ] && mine 101; echo "dev wallet balance: $(wcli "$DEV" getbalance) BTC" ;;
  mine) req 1 "$@"; mine "$@" ;;
  send) req 2 "$@"; dev_wallet; wcli "$DEV" sendtoaddress "$1" "$2" ;;
  balance) dev_wallet; wcli "$DEV" getbalance ;;
  newaddress) dev_wallet; wcli "$DEV" getnewaddress "" "${1:-bech32m}" ;;
  import-descriptor) req 2 "$@"; import_descriptor "$1" "$2" ;;
  cli) cli "$@" ;;
  *) usage; exit 1 ;;
esac
