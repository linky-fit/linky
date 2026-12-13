#!/usr/bin/env bash
# Journey-test stack (all backends, production builds + last releases).
#   up | urls | down | logs [svc...] | browser open|close|kill|delete <dev> [engine] [url]
#   pw <dev> <args...> | inventory <dev> | seed <dev> [opts] | inspector <dev> [tag]
#   native ios <udid>|android <serial> | wallet <name> <cmd> | ln invoice|quote|address ...
#   mint auto|hold|pending | latency <dev> <ms> | time <dev> <tap> <until>
#   bench [startup|payments] [release] [args] | bank pay <czk> <vs> | bitcoin <cmd>
set -euo pipefail
root=$(git rev-parse --show-toplevel); name=$(basename "$root" | tr '[:upper:]' '[:lower:]' | tr -c 'a-z0-9_\n-' '-')
slot=${LINKY_JOURNEY_SLOT:-$(($(printf %s "$root" | cksum | cut -d' ' -f1) % 100 + 1))}; port=$((30000 + slot * 20)); home=$root/.journey
latest_tag() { git -C "$root" tag -l "$1-v*" --sort=-v:refname | head -1; }
bun_ver() { git -C "$root" show "$1:package.json" | sed -n 's/.*"packageManager": "bun@\(.*\)".*/\1/p'; }
export COMPOSE_PROJECT_NAME="$name-journey" LINKY_JOURNEY_ROOT=$root LINKY_JOURNEY_HOME=$home \
  LINKY_JOURNEY_IMAGE="linky-journey-$name" LINKY_JOURNEY_HEAD_SHA=$(git -C "$root" rev-parse HEAD) LINKY_JOURNEY_BUN_VERSION=$(bun_ver HEAD) \
  LINKY_JOURNEY_LINKY_RELEASE=${LINKY_JOURNEY_LINKY_RELEASE:-$(latest_tag linky)} LINKY_JOURNEY_FAZOLE_RELEASE=${LINKY_JOURNEY_FAZOLE_RELEASE:-$(latest_tag fazole)}
export LINKY_JOURNEY_LINKY_RELEASE_SHA=$(git -C "$root" rev-parse "$LINKY_JOURNEY_LINKY_RELEASE^{commit}") \
  LINKY_JOURNEY_FAZOLE_RELEASE_SHA=$(git -C "$root" rev-parse "$LINKY_JOURNEY_FAZOLE_RELEASE^{commit}") \
  LINKY_JOURNEY_LINKY_RELEASE_BUN_VERSION=$(bun_ver "$LINKY_JOURNEY_LINKY_RELEASE") LINKY_JOURNEY_FAZOLE_RELEASE_BUN_VERSION=$(bun_ver "$LINKY_JOURNEY_FAZOLE_RELEASE")
if git -C "$root" cat-file -e "$LINKY_JOURNEY_LINKY_RELEASE:apps/linky-app/package.json" 2>/dev/null; then
  export LINKY_JOURNEY_LINKY_RELEASE_APP=apps/linky-app LINKY_JOURNEY_LINKY_RELEASE_VITE_APP=apps/linky-app LINKY_JOURNEY_LINKY_RELEASE_EXPO_APP="" LINKY_JOURNEY_LINKY_RELEASE_COMMAND="./node_modules/.bin/vite preview --host 0.0.0.0 --port 80 --strictPort"
else
  export LINKY_JOURNEY_LINKY_RELEASE_APP=apps/linky LINKY_JOURNEY_LINKY_RELEASE_VITE_APP="" LINKY_JOURNEY_LINKY_RELEASE_EXPO_APP=apps/linky LINKY_JOURNEY_LINKY_RELEASE_COMMAND="bun scripts/preview.ts --host 0.0.0.0 --port 80"
fi
mint_mode() { export LINKY_JOURNEY_MINT_MODE=$1 LINKY_JOURNEY_MINT_SELF_PAYS=$([ "$1" = hold ] && echo false || echo true) LINKY_JOURNEY_MINT_PAYS_OUT=$([ "$1" = pending ] && echo PENDING || echo SETTLED); }
mint_mode "$(cat "$home/mint-mode" 2>/dev/null || echo auto)"
export LINKY_JOURNEY_LINKY_PORT=$port LINKY_JOURNEY_LINKY_RELEASE_PORT=$((port + 1)) LINKY_JOURNEY_FAZOLE_PORT=$((port + 2)) \
  LINKY_JOURNEY_FAZOLE_RELEASE_PORT=$((port + 3)) LINKY_JOURNEY_OPERATOR_PORT=$((port + 4)) LINKY_JOURNEY_PUSH_PORT=$((port + 6)) \
  LINKY_JOURNEY_BANK_PORT=$((port + 7)) LINKY_E2E_NOSTR_PORT=$((port + 8)) LINKY_E2E_EVOLU_PORT=$((port + 9)) \
  LINKY_E2E_MINT_PORT=$((port + 10)) LINKY_E2E_TARGET_MINT_PORT=$((port + 11)) LINKY_E2E_NPUBCASH_PORT=$((port + 12)) \
  LINKY_E2E_BITCOIND_PORT=$((port + 13)) LINKY_E2E_ESPLORA_PORT=$((port + 14)) LINKY_E2E_EXPLORER_PORT=$((port + 15)) \
  LINKY_JOURNEY_BLOSSOM_PORT=$((port + 16)) LINKY_JOURNEY_HOOKED_PORT=$((port + 17)) \
  LINKY_JOURNEY_NOSTR_RELAY_URL="ws://localhost:$((port + 8))" LINKY_JOURNEY_OPERATOR_NPUB=npub1j3ntgmxzkw4rrxeh5ksrkca4tq994exjxxz2xr8dwp6xzgtjqq3s490wfg \
  LINKSHU_MINT_URL="http://localhost:$((port + 10))" LINKSHU_TARGET_MINT_URL="http://localhost:$((port + 11))"
native_app_id=fit.linky.expo.dev
compose=(docker compose -f "$root/docker-compose.dev.yml" -f "$root/docker/journey/compose.yml" --profile integration --profile bitcoin)
urls() {
  printf '%-34s %s\n' "Linky" "http://localhost:$LINKY_JOURNEY_LINKY_PORT" "Linky $LINKY_JOURNEY_LINKY_RELEASE" "http://localhost:$LINKY_JOURNEY_LINKY_RELEASE_PORT" \
    "Linky with test hooks" "http://localhost:$LINKY_JOURNEY_HOOKED_PORT" "Fazole" "http://localhost:$LINKY_JOURNEY_FAZOLE_PORT" \
    "Fazole $LINKY_JOURNEY_FAZOLE_RELEASE" "http://localhost:$LINKY_JOURNEY_FAZOLE_RELEASE_PORT" "On-chain operator console" "http://localhost:$LINKY_JOURNEY_OPERATOR_PORT" \
    "Nostr relay" "$LINKY_JOURNEY_NOSTR_RELAY_URL" "Evolu relay" "ws://localhost:$LINKY_E2E_EVOLU_PORT" \
    "Main mint ($LINKY_JOURNEY_MINT_MODE)" "$LINKSHU_MINT_URL" "Second mint" "$LINKSHU_TARGET_MINT_URL" \
    "Lightning addresses" "<npub>@localhost:$LINKY_E2E_NPUBCASH_PORT" "Push service" "http://localhost:$LINKY_JOURNEY_PUSH_PORT" \
    "Fake MONETA" "http://localhost:$LINKY_JOURNEY_BANK_PORT" "Blossom server" "https://localhost:$LINKY_JOURNEY_BLOSSOM_PORT" \
    "Block explorer" "http://localhost:$LINKY_E2E_EXPLORER_PORT"
}
pw() { local d=${1:?device}; shift; mkdir -p "$home/work/$d"; (cd "$home/work/$d" && playwright-cli -s="j$slot-$d" "$@"); }
run_js() { local out; out=$(pw "$1" --raw run-code "async (page) => ($(cat "$root/scripts/journey/$2"))(page, $3)"); jq . <<<"$out" 2>/dev/null || { echo "$out" >&2 && exit 1; }; }
browser() {
  local action=${1:?open, close, kill or delete} device=${2:?device} profile="$home/profiles/$2"
  case $action in
    open)
      local engine=${3:-$(cat "$profile.engine" 2>/dev/null || echo chromium)}; mkdir -p "$profile"; echo "$engine" >"$profile.engine"
      jq -n --arg engine "$engine" --arg profile "$profile" --argjson headless "$([ -n "${HEADED-}" ] && echo false || echo true)" \
        --argjson blocked "$(jq -R . "$root/scripts/journey/blocked-origins.txt" | jq -s .)" \
        '{browser:{browserName:$engine,userDataDir:$profile,launchOptions:{headless:$headless,args:(if $engine=="chromium" then ["--ignore-certificate-errors"] else [] end)},contextOptions:({viewport:{width:390,height:844},deviceScaleFactor:2,hasTouch:true,ignoreHTTPSErrors:true}+(if $engine=="chromium" then {permissions:["clipboard-read","clipboard-write"]} else {} end))},network:{blockedOrigins:$blocked}}' >"$profile.json"
      pw "$device" open ${4:+"$4"} --config="$profile.json" ;;
    close) pw "$device" close ;;
    kill) pkill -9 -f -- "$profile" || true ;;
    delete) pw "$device" close >/dev/null 2>&1 || true; pkill -9 -f -- "$profile" || true; rm -rf "$profile" "$profile.engine" "$profile.json" "$home/work/$device" ;;
    *) echo "unknown browser action: $action" >&2 && exit 1 ;;
  esac
}
command=${1:-}; shift || true
case $command in
  up) for ref in "$LINKY_JOURNEY_LINKY_RELEASE" "$LINKY_JOURNEY_FAZOLE_RELEASE"; do [ -d "$home/src/$ref" ] || { mkdir -p "$home/src/$ref" && git -C "$root" archive "$ref" | tar -x -C "$home/src/$ref"; }; done
    "${compose[@]}" up -d --build --wait; bash "$root/scripts/bitcoin-regtest.sh" init; urls ;;
  urls) urls ;;
  down) "${compose[@]}" down --volumes; pkill -9 -f -- "$home/profiles/" || true; rm -rf "$home/profiles" "$home/wallets" "$home/work" "$home/mint-mode" ;;
  logs) "${compose[@]}" logs "$@" ;;
  browser) browser "$@" ;;
  pw) pw "$@" ;;
  inventory) pw "${1:?device}" --raw run-code --filename="$root/scripts/journey/inventory.js" | jq 'fromjson? // .' ;;
  seed) [ "${1:-}" = --help ] && exec bun "$root/apps/linky/e2e/journey/seed.ts" --help
    device=${1:?device}; shift; payload=$(bun "$root/apps/linky/e2e/journey/seed.ts" "$@"); [ -n "$payload" ] && run_js "$device" seed.js "$payload" || true ;;
  inspector) device=${1:?device} tag=${2:-}
    if data=$(xcrun simctl get_app_container "$device" "$native_app_id" data 2>/dev/null); then
      sqlite3 -json "$data/Library/Caches/linky.inspector.db" "SELECT row FROM rows ORDER BY id" | jq -s --arg tag "$tag" \
        '[(.[0]//[])[].row|fromjson] as $a|[$a[]|select($tag=="" or .tag==$tag or .channel==$tag)] as $h|{total:($a|length),matched:($h|length),rows:[$h[-100:][]|{at,channel,tag,summary,payload}]}'
    else run_js "$device" inspector.js "$(jq -n --arg tag "$tag" '{ tag: (if $tag == "" then null else $tag end) }')"; fi ;;
  wallet) bun "$root/apps/linky/e2e/journey/wallet.ts" "$@" ;;
  ln) case ${1:-} in
      invoice) curl -sf -X POST "$LINKSHU_TARGET_MINT_URL/v1/mint/quote/bolt11" -H 'content-type: application/json' -d "{\"amount\":${2:?sat},\"unit\":\"sat\"}" | jq -r '"quote \(.quote)\n\(.request)"' ;;
      quote) curl -sf "$LINKSHU_TARGET_MINT_URL/v1/mint/quote/bolt11/${2:?quote id}" | jq -r .state ;;
      address) cb=$(curl -sf "http://localhost:$LINKY_E2E_NPUBCASH_PORT/.well-known/lnurlp/${2:?npub}" | jq -r .callback); curl -sf "$cb?amount=$((${3:?sat} * 1000))" | jq -r .pr ;;
      *) echo "usage: bun run journey ln invoice <sat> | quote <id> | address <npub> <sat>" >&2 && exit 1 ;;
    esac ;;
  mint) case ${1:-} in auto|hold|pending) mkdir -p "$home" && echo "$1" >"$home/mint-mode" && mint_mode "$1" ;; *) echo "usage: bun run journey mint auto|hold|pending" >&2 && exit 1 ;; esac
    "${compose[@]}" up -d --wait cashu-mint ;;
  latency) run_js "${1:?device}" timing.js "{ mints: ['$LINKSHU_MINT_URL', '$LINKSHU_TARGET_MINT_URL'], delayMs: ${2:?ms} }" ;;
  time) run_js "${1:?device}" timing.js "{ mints: ['$LINKSHU_MINT_URL', '$LINKSHU_TARGET_MINT_URL'], tap: page.${2:?locator to tap}, until: page.${3:?locator to wait for} }" ;;
  bench) [ "$LINKY_JOURNEY_MINT_MODE" = auto ] || { echo "the benchmark needs: bun run journey mint auto" >&2 && exit 1; }
    suite=payments.bench.ts; case ${1:-} in startup|payments) suite="$1.bench.ts"; shift ;; esac
    target=head target_port=$LINKY_JOURNEY_HOOKED_PORT
    [ "${1:-}" = release ] && shift && target=release target_port=$LINKY_JOURNEY_LINKY_RELEASE_PORT
    [ "$target" = release ] && [ "$LINKY_JOURNEY_LINKY_RELEASE_APP" = apps/linky-app ] && { echo "$LINKY_JOURNEY_LINKY_RELEASE is the Vite app; measure it from its own worktree against http://localhost:$target_port" >&2; exit 1; }
    cd "$root/apps/linky" && BENCH_LABEL=${BENCH_LABEL:-$target} BENCH_BASE_URL="http://localhost:$target_port" bunx playwright test -c bench/playwright.config.ts "$suite" "$@" ;;
  native) cd "$root/apps/linky"
    export LANG=en_US.UTF-8 EXPO_PUBLIC_NOSTR_RELAYS=$LINKY_JOURNEY_NOSTR_RELAY_URL EXPO_PUBLIC_NOSTR_SEARCH_RELAYS=$LINKY_JOURNEY_NOSTR_RELAY_URL \
      EXPO_PUBLIC_EVOLU_SERVER_URLS=ws://localhost:$LINKY_E2E_EVOLU_PORT EXPO_PUBLIC_MAIN_MINT_URL=$LINKSHU_MINT_URL \
      EXPO_PUBLIC_NPUB_CASH_SERVER_URL=http://localhost:$LINKY_E2E_NPUBCASH_PORT EXPO_PUBLIC_NPUB_CASH_UPSTREAM_URL= \
      EXPO_PUBLIC_ALLOW_INSECURE_LOCALHOST_RELAYS=1 EXPO_PUBLIC_PUSH_SERVER_URL=http://localhost:$LINKY_JOURNEY_PUSH_PORT \
      EXPO_PUBLIC_BLOSSOM_SERVER_URL=https://localhost:$LINKY_JOURNEY_BLOSSOM_PORT EXPO_PUBLIC_ONCHAIN_OPERATOR_NPUB=$LINKY_JOURNEY_OPERATOR_NPUB
    case ${1:-} in
      ios) udid=${2:?simulator UDID}; [ -d ios ] || npx expo prebuild --platform ios
        xcodebuild -workspace ios/LinkyExpoDev.xcworkspace -scheme LinkyExpoDev -configuration Release -sdk iphonesimulator -destination 'generic/platform=iOS Simulator' -derivedDataPath ios/build CODE_SIGN_IDENTITY=- -quiet
        xcrun simctl uninstall "$udid" "$native_app_id"; xcrun simctl install "$udid" ios/build/Build/Products/Release-iphonesimulator/LinkyExpoDev.app ;;
      android) serial=${2:?emulator serial}
        grep -qs usesCleartextTraffic android/app/src/main/AndroidManifest.xml || LINKY_NATIVE_SERVICES=local npx expo prebuild --clean --platform android
        rm -rf android/app/build/generated/assets/react; (cd android && ./gradlew assembleRelease -q)
        adb -s "$serial" uninstall "$native_app_id" || true; adb -s "$serial" install android/app/build/outputs/apk/release/app-release.apk
        for p in $LINKY_E2E_NOSTR_PORT $LINKY_E2E_EVOLU_PORT $LINKY_E2E_MINT_PORT $LINKY_E2E_TARGET_MINT_PORT $LINKY_E2E_NPUBCASH_PORT $LINKY_JOURNEY_PUSH_PORT $LINKY_JOURNEY_BLOSSOM_PORT; do adb -s "$serial" reverse "tcp:$p" "tcp:$p" >/dev/null; done ;;
      *) echo "usage: bun run journey native ios <simulator UDID> | android <emulator serial>" >&2 && exit 1 ;;
    esac ;;
  bank) [ "${1:-}" = pay ] || { echo "usage: bun run journey bank pay <czk> <variable symbol>" >&2 && exit 1; }
    curl -sf -X POST "http://localhost:$LINKY_JOURNEY_BANK_PORT/transfers" -H 'content-type: application/json' -d "{\"amountCzk\":${2:?czk},\"vs\":\"${3:?variable symbol}\"}" && echo ;;
  bitcoin) bash "$root/scripts/bitcoin-regtest.sh" "$@" ;;
  *) sed -n '2,/^set -euo/p' "$0" | sed '$d; s/^# \{0,1\}//' ;;
esac
