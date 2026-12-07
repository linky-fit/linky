#!/usr/bin/env bash
# The journey-test stack of this checkout: every backend, the apps as production builds, the last releases
# beside them, and what a tester needs around a browser or a phone. Run by hand before a release; CI never runs it.
# The journey-testing skill says how to test with it.
#   bun run journey up                    build and start everything, then print the URLs
#   bun run journey urls                  the URLs again
#   bun run journey down                  stop the stack and drop its data, browser profiles and wallets
#   bun run journey logs [service...]     compose logs
#   bun run journey browser open <device> [chromium|webkit|firefox] [url]
#   bun run journey browser close|kill|delete <device>
#   bun run journey pw <device> <playwright-cli command...>
#   bun run journey inventory <device>    what the page's origin stores
#   bun run journey seed <device> [options]           give the device's account a heavy history; --help lists the sizes
#   bun run journey inspector <device> [tag|channel]  the device's inspector rows (e.g. WriteSlow); a simulator UDID reads the phone app's
#   bun run journey native ios <udid>|android <serial>  build this checkout's Release app against the stack and install it fresh
#   bun run journey wallet <name> <command>           a Cashu wallet outside the apps; no command prints its usage
#   bun run journey ln invoice <sat>                  an invoice for an app to pay
#   bun run journey ln quote <id>                     whether that invoice was paid
#   bun run journey ln address <npub> <sat>           an invoice from a Lightning address of the stack
#   bun run journey mint auto|hold|pending            hold: the main mint's invoices stay unpaid; pending: its payments out stay pending
#   bun run journey latency <device> <ms>             delay every mint request of that browser
#   bun run journey time <device> <tap> <until>       tap one locator, wait for another, print the time and the mint requests
#   bun run journey bench [startup|payments] [release] [playwright args]  run a benchmark in apps/linky/bench on head or the last release
#   bun run journey bank pay <czk> <variable symbol>  book a transfer at the fake MONETA
#   bun run journey bitcoin <command>                 scripts/bitcoin-regtest.sh against this stack
set -euo pipefail

root=$(git rev-parse --show-toplevel)
name=$(basename "$root" | tr '[:upper:]' '[:lower:]' | tr -c 'a-z0-9_\n-' '-')
# Stable per checkout; set LINKY_JOURNEY_SLOT (1-100) when two checkouts land on the same ports.
slot=${LINKY_JOURNEY_SLOT:-$(($(printf %s "$root" | cksum | cut -d' ' -f1) % 100 + 1))}
port=$((30000 + slot * 20))
home=$root/.journey

latest_tag() { git -C "$root" tag -l "$1-v*" --sort=-v:refname | head -1; }
bun_version() { git -C "$root" show "$1:package.json" | sed -n 's/.*"packageManager": "bun@\(.*\)".*/\1/p'; }

export COMPOSE_PROJECT_NAME="$name-journey"
export LINKY_JOURNEY_ROOT=$root
export LINKY_JOURNEY_HOME=$home
export LINKY_JOURNEY_IMAGE="linky-journey-$name"
export LINKY_JOURNEY_HEAD_SHA=$(git -C "$root" rev-parse HEAD)
export LINKY_JOURNEY_BUN_VERSION=$(bun_version HEAD)
# Any ref works; the default is the last release of each app.
export LINKY_JOURNEY_LINKY_RELEASE=${LINKY_JOURNEY_LINKY_RELEASE:-$(latest_tag linky)}
export LINKY_JOURNEY_FAZOLE_RELEASE=${LINKY_JOURNEY_FAZOLE_RELEASE:-$(latest_tag fazole)}
export LINKY_JOURNEY_LINKY_RELEASE_SHA=$(git -C "$root" rev-parse "$LINKY_JOURNEY_LINKY_RELEASE^{commit}")
export LINKY_JOURNEY_FAZOLE_RELEASE_SHA=$(git -C "$root" rev-parse "$LINKY_JOURNEY_FAZOLE_RELEASE^{commit}")
export LINKY_JOURNEY_LINKY_RELEASE_BUN_VERSION=$(bun_version "$LINKY_JOURNEY_LINKY_RELEASE")
export LINKY_JOURNEY_FAZOLE_RELEASE_BUN_VERSION=$(bun_version "$LINKY_JOURNEY_FAZOLE_RELEASE")
# Linky releases up to linky-v26.12.1 are the Vite build of apps/linky-app.
if git -C "$root" cat-file -e "$LINKY_JOURNEY_LINKY_RELEASE:apps/linky-app/package.json" 2>/dev/null; then
  export LINKY_JOURNEY_LINKY_RELEASE_APP=apps/linky-app LINKY_JOURNEY_LINKY_RELEASE_VITE_APP=apps/linky-app
  export LINKY_JOURNEY_LINKY_RELEASE_EXPO_APP=""
  export LINKY_JOURNEY_LINKY_RELEASE_COMMAND="./node_modules/.bin/vite preview --host 0.0.0.0 --port 80 --strictPort"
else
  export LINKY_JOURNEY_LINKY_RELEASE_APP=apps/linky LINKY_JOURNEY_LINKY_RELEASE_VITE_APP=""
  export LINKY_JOURNEY_LINKY_RELEASE_EXPO_APP=apps/linky
  export LINKY_JOURNEY_LINKY_RELEASE_COMMAND="bun scripts/preview.ts --host 0.0.0.0 --port 80"
fi
# auto: FakeWallet settles everything. hold: its invoices stay unpaid. pending: its payments out stay pending.
mint_mode() {
  export LINKY_JOURNEY_MINT_MODE=$1
  export LINKY_JOURNEY_MINT_SELF_PAYS=$([ "$1" = hold ] && echo false || echo true)
  export LINKY_JOURNEY_MINT_PAYS_OUT=$([ "$1" = pending ] && echo PENDING || echo SETTLED)
}
mint_mode "$(cat "$home/mint-mode" 2>/dev/null || echo auto)"

export LINKY_JOURNEY_LINKY_PORT=$port
export LINKY_JOURNEY_LINKY_RELEASE_PORT=$((port + 1))
export LINKY_JOURNEY_FAZOLE_PORT=$((port + 2))
export LINKY_JOURNEY_FAZOLE_RELEASE_PORT=$((port + 3))
export LINKY_JOURNEY_OPERATOR_PORT=$((port + 4))
export LINKY_JOURNEY_ERRORS_PORT=$((port + 5))
export LINKY_JOURNEY_PUSH_PORT=$((port + 6))
export LINKY_JOURNEY_BANK_PORT=$((port + 7))
export LINKY_E2E_NOSTR_PORT=$((port + 8))
export LINKY_E2E_EVOLU_PORT=$((port + 9))
export LINKY_E2E_MINT_PORT=$((port + 10))
export LINKY_E2E_TARGET_MINT_PORT=$((port + 11))
export LINKY_E2E_NPUBCASH_PORT=$((port + 12))
export LINKY_E2E_BITCOIND_PORT=$((port + 13))
export LINKY_E2E_ESPLORA_PORT=$((port + 14))
export LINKY_E2E_EXPLORER_PORT=$((port + 15))
export LINKY_JOURNEY_BLOSSOM_PORT=$((port + 16))
export LINKY_JOURNEY_HOOKED_PORT=$((port + 17))
export LINKY_JOURNEY_NOSTR_RELAY_URL="ws://localhost:$LINKY_E2E_NOSTR_PORT"
# The dev operator of apps/onchain-operator/README.md.
export LINKY_JOURNEY_OPERATOR_NPUB=npub1j3ntgmxzkw4rrxeh5ksrkca4tq994exjxxz2xr8dwp6xzgtjqq3s490wfg
export LINKSHU_MINT_URL="http://localhost:$LINKY_E2E_MINT_PORT"
export LINKSHU_TARGET_MINT_URL="http://localhost:$LINKY_E2E_TARGET_MINT_PORT"

native_app_id=fit.linky.expo.dev

compose=(docker compose -f "$root/docker-compose.dev.yml" -f "$root/docker/journey/compose.yml"
  --profile integration --profile bitcoin)

urls() {
  printf '%-34s %s\n' \
    "Linky" "http://localhost:$LINKY_JOURNEY_LINKY_PORT" \
    "Linky $LINKY_JOURNEY_LINKY_RELEASE" "http://localhost:$LINKY_JOURNEY_LINKY_RELEASE_PORT" \
    "Linky with test hooks" "http://localhost:$LINKY_JOURNEY_HOOKED_PORT" \
    "Fazole" "http://localhost:$LINKY_JOURNEY_FAZOLE_PORT" \
    "Fazole $LINKY_JOURNEY_FAZOLE_RELEASE" "http://localhost:$LINKY_JOURNEY_FAZOLE_RELEASE_PORT" \
    "On-chain operator console" "http://localhost:$LINKY_JOURNEY_OPERATOR_PORT" \
    "Error tracker" "http://localhost:$LINKY_JOURNEY_ERRORS_PORT" \
    "Nostr relay" "$LINKY_JOURNEY_NOSTR_RELAY_URL" \
    "Evolu relay" "ws://localhost:$LINKY_E2E_EVOLU_PORT" \
    "Main mint ($LINKY_JOURNEY_MINT_MODE)" "$LINKSHU_MINT_URL" \
    "Second mint" "$LINKSHU_TARGET_MINT_URL" \
    "Lightning addresses" "<npub>@localhost:$LINKY_E2E_NPUBCASH_PORT" \
    "Push service" "http://localhost:$LINKY_JOURNEY_PUSH_PORT" \
    "Fake MONETA" "http://localhost:$LINKY_JOURNEY_BANK_PORT" \
    "Blossom server" "https://localhost:$LINKY_JOURNEY_BLOSSOM_PORT" \
    "Block explorer" "http://localhost:$LINKY_E2E_EXPLORER_PORT"
}

# One browser profile per device; the session name stays short because playwright-cli puts it in a socket path.
pw() {
  local device=${1:?device}
  shift
  mkdir -p "$home/work/$device"
  (cd "$home/work/$device" && playwright-cli -s="j$slot-$device" "$@")
}

browser() {
  local action=${1:?open, close, kill or delete} device=${2:?device}
  local profile="$home/profiles/$device"
  case $action in
    open)
      local engine=${3:-$(cat "$profile.engine" 2>/dev/null || echo chromium)}
      mkdir -p "$profile"
      echo "$engine" >"$profile.engine"
      # Production hosts the apps would otherwise reach from localhost fail instead.
      # The stack's blossom server has a self-signed certificate. Chromium needs the flag as well,
      # because ignoreHTTPSErrors leaves out the service worker, which fetches the images. Only Chromium can
      # grant the clipboard, which the apps' Copy and Paste buttons use.
      jq -n --arg engine "$engine" --arg profile "$profile" --argjson headless "$([ -n "${HEADED-}" ] && echo false || echo true)" \
        --argjson blocked "$(jq -R . "$root/scripts/journey/blocked-origins.txt" | jq -s .)" '{
          browser: {
            browserName: $engine,
            userDataDir: $profile,
            launchOptions: { headless: $headless, args: (if $engine == "chromium" then ["--ignore-certificate-errors"] else [] end) },
            contextOptions: ({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true, ignoreHTTPSErrors: true }
              + (if $engine == "chromium" then { permissions: ["clipboard-read", "clipboard-write"] } else {} end))
          },
          network: { blockedOrigins: $blocked }
        }' >"$profile.json"
      pw "$device" open ${4:+"$4"} --config="$profile.json"
      ;;
    close) pw "$device" close ;;
    # A crash, as opposed to closing: nothing gets to flush.
    kill) pkill -9 -f -- "$profile" || true ;;
    delete)
      pw "$device" close >/dev/null 2>&1 || true
      pkill -9 -f -- "$profile" || true
      rm -rf "$profile" "$profile.engine" "$profile.json" "$home/work/$device"
      ;;
    *) echo "unknown browser action: $action" >&2 && exit 1 ;;
  esac
}

# Runs scripts/journey/timing.js in the device's browser with the given options.
timing() {
  local out
  out=$(pw "$1" --raw run-code "async (page) => ($(cat "$root/scripts/journey/timing.js"))(page, {
    mints: ['$LINKSHU_MINT_URL', '$LINKSHU_TARGET_MINT_URL'], $2 })")
  # Anything but JSON is playwright-cli reporting an error.
  jq . <<<"$out" 2>/dev/null || { echo "$out" >&2 && exit 1; }
}

command=${1:-}
shift || true
case $command in
  up)
    for ref in "$LINKY_JOURNEY_LINKY_RELEASE" "$LINKY_JOURNEY_FAZOLE_RELEASE"; do
      [ -d "$home/src/$ref" ] && continue
      mkdir -p "$home/src/$ref"
      git -C "$root" archive "$ref" | tar -x -C "$home/src/$ref"
    done
    "${compose[@]}" up -d --build --wait
    bash "$root/scripts/bitcoin-regtest.sh" init
    urls
    ;;
  urls) urls ;;
  down)
    "${compose[@]}" down --volumes
    # Accounts and ecash of the dropped backends would mislead the next run.
    pkill -9 -f -- "$home/profiles/" || true
    rm -rf "$home/profiles" "$home/wallets" "$home/work" "$home/mint-mode"
    ;;
  logs) "${compose[@]}" logs "$@" ;;
  browser) browser "$@" ;;
  pw) pw "$@" ;;
  inventory) pw "${1:?device}" --raw run-code --filename="$root/scripts/journey/inventory.js" | jq 'fromjson? // .' ;;
  seed)
    [ "${1:-}" = --help ] && exec bun "$root/apps/linky/e2e/journey/seed.ts" --help
    device=${1:?device}
    shift
    payload=$(bun "$root/apps/linky/e2e/journey/seed.ts" "$@")
    [ -n "$payload" ] || exit 0
    out=$(pw "$device" --raw run-code "async (page) => ($(cat "$root/scripts/journey/seed.js"))(page, $payload)")
    jq . <<<"$out" 2>/dev/null || { echo "$out" >&2 && exit 1; }
    ;;
  inspector)
    device=${1:?device}
    tag=${2:-}
    if data=$(xcrun simctl get_app_container "$device" "$native_app_id" data 2>/dev/null); then
      sqlite3 -json "$data/Library/Caches/linky.inspector.db" "SELECT row FROM rows ORDER BY id" | jq -s --arg tag "$tag" '
        [(.[0] // [])[].row | fromjson] as $all
        | [$all[] | select($tag == "" or .tag == $tag or .channel == $tag)] as $hit
        | { total: ($all | length), matched: ($hit | length), rows: [$hit[-100:][] | { at, channel, tag, summary, payload }] }'
      exit
    fi
    arg=$(jq -n --arg tag "$tag" '{ tag: (if $tag == "" then null else $tag end) }')
    out=$(pw "$device" --raw run-code "async (page) => ($(cat "$root/scripts/journey/inspector.js"))(page, $arg)")
    jq . <<<"$out" 2>/dev/null || { echo "$out" >&2 && exit 1; }
    ;;
  wallet) bun "$root/apps/linky/e2e/journey/wallet.ts" "$@" ;;
  ln)
    case ${1:-} in
      # A quote at the second mint, so an app holding funds at the main mint pays it over Lightning.
      invoice)
        curl -sf -X POST "$LINKSHU_TARGET_MINT_URL/v1/mint/quote/bolt11" -H 'content-type: application/json' \
          -d "{\"amount\":${2:?sat},\"unit\":\"sat\"}" | jq -r '"quote \(.quote)\n\(.request)"'
        ;;
      quote) curl -sf "$LINKSHU_TARGET_MINT_URL/v1/mint/quote/bolt11/${2:?quote id}" | jq -r .state ;;
      address)
        callback=$(curl -sf "http://localhost:$LINKY_E2E_NPUBCASH_PORT/.well-known/lnurlp/${2:?npub}" | jq -r .callback)
        curl -sf "$callback?amount=$((${3:?sat} * 1000))" | jq -r .pr
        ;;
      *) echo "usage: bun run journey ln invoice <sat> | quote <id> | address <npub> <sat>" >&2 && exit 1 ;;
    esac
    ;;
  mint)
    case ${1:-} in
      auto | hold | pending) mkdir -p "$home" && echo "$1" >"$home/mint-mode" && mint_mode "$1" ;;
      *) echo "usage: bun run journey mint auto|hold|pending" >&2 && exit 1 ;;
    esac
    "${compose[@]}" up -d --wait cashu-mint
    ;;
  latency) timing "${1:?device}" "delayMs: ${2:?ms}" ;;
  time) timing "${1:?device}" "tap: page.${2:?locator to tap}, until: page.${3:?locator to wait for}" ;;
  # The last release is built with the Playwright hooks too, so it can be measured beside the head.
  bench)
    [ "$LINKY_JOURNEY_MINT_MODE" = auto ] || { echo "the benchmark needs: bun run journey mint auto" >&2 && exit 1; }
    suite=payments.bench.ts
    case ${1:-} in
      startup) suite=startup.bench.ts; shift ;;
      payments) suite=payments.bench.ts; shift ;;
    esac
    target=head target_port=$LINKY_JOURNEY_HOOKED_PORT
    [ "${1:-}" = release ] && shift && target=release target_port=$LINKY_JOURNEY_LINKY_RELEASE_PORT
    if [ "$target" = release ] && [ "$LINKY_JOURNEY_LINKY_RELEASE_APP" = apps/linky-app ]; then
      cat >&2 <<EOM
$LINKY_JOURNEY_LINKY_RELEASE is the Vite app, and this benchmark drives the Expo app's screens.
Measure it with the payments benchmark of its own tree, against this stack:
  git worktree add <dir> $LINKY_JOURNEY_LINKY_RELEASE && cd <dir> && bun install
  cd apps/linky-app && BENCH_LABEL=release BENCH_BASE_URL=http://localhost:$target_port \\
    LINKSHU_MINT_URL=$LINKSHU_MINT_URL LINKSHU_TARGET_MINT_URL=$LINKSHU_TARGET_MINT_URL \\
    bunx playwright test -c bench/playwright.config.ts payments.bench.ts
EOM
      exit 1
    fi
    cd "$root/apps/linky"
    BENCH_LABEL=${BENCH_LABEL:-$target} BENCH_BASE_URL="http://localhost:$target_port" \
      bunx playwright test -c bench/playwright.config.ts "$suite" "$@"
    ;;
  native)
    cd "$root/apps/linky"
    # Release bundles inline these; a fresh install takes them as its defaults.
    export LANG=en_US.UTF-8 \
      EXPO_PUBLIC_NOSTR_RELAYS=$LINKY_JOURNEY_NOSTR_RELAY_URL \
      EXPO_PUBLIC_NOSTR_SEARCH_RELAYS=$LINKY_JOURNEY_NOSTR_RELAY_URL \
      EXPO_PUBLIC_EVOLU_SERVER_URLS=ws://localhost:$LINKY_E2E_EVOLU_PORT \
      EXPO_PUBLIC_MAIN_MINT_URL=$LINKSHU_MINT_URL \
      EXPO_PUBLIC_NPUB_CASH_SERVER_URL=http://localhost:$LINKY_E2E_NPUBCASH_PORT \
      EXPO_PUBLIC_NPUB_CASH_UPSTREAM_URL= \
      EXPO_PUBLIC_ALLOW_INSECURE_LOCALHOST_RELAYS=1 \
      EXPO_PUBLIC_PUSH_SERVER_URL=http://localhost:$LINKY_JOURNEY_PUSH_PORT \
      EXPO_PUBLIC_BLOSSOM_SERVER_URL=https://localhost:$LINKY_JOURNEY_BLOSSOM_PORT \
      EXPO_PUBLIC_ONCHAIN_OPERATOR_NPUB=$LINKY_JOURNEY_OPERATOR_NPUB
    case ${1:-} in
      ios)
        udid=${2:?simulator UDID}
        [ -d ios ] || npx expo prebuild --platform ios
        # Ad-hoc signing gives the app the keychain expo-secure-store reads the account keys from.
        xcodebuild -workspace ios/LinkyExpoDev.xcworkspace -scheme LinkyExpoDev -configuration Release \
          -sdk iphonesimulator -destination 'generic/platform=iOS Simulator' -derivedDataPath ios/build \
          CODE_SIGN_IDENTITY=- -quiet
        xcrun simctl uninstall "$udid" "$native_app_id"
        xcrun simctl install "$udid" ios/build/Build/Products/Release-iphonesimulator/LinkyExpoDev.app
        ;;
      android)
        serial=${2:?emulator serial}
        grep -qs usesCleartextTraffic android/app/src/main/AndroidManifest.xml ||
          LINKY_NATIVE_SERVICES=local npx expo prebuild --clean --platform android
        rm -rf android/app/build/generated/assets/react
        (cd android && ./gradlew assembleRelease -q)
        adb -s "$serial" uninstall "$native_app_id" || true
        adb -s "$serial" install android/app/build/outputs/apk/release/app-release.apk
        for p in $LINKY_E2E_NOSTR_PORT $LINKY_E2E_EVOLU_PORT $LINKY_E2E_MINT_PORT $LINKY_E2E_TARGET_MINT_PORT \
          $LINKY_E2E_NPUBCASH_PORT $LINKY_JOURNEY_PUSH_PORT $LINKY_JOURNEY_BLOSSOM_PORT; do
          adb -s "$serial" reverse "tcp:$p" "tcp:$p" >/dev/null
        done
        ;;
      *) echo "usage: bun run journey native ios <simulator UDID> | android <emulator serial>" >&2 && exit 1 ;;
    esac
    ;;
  bank)
    [ "${1:-}" = pay ] || { echo "usage: bun run journey bank pay <czk> <variable symbol>" >&2 && exit 1; }
    curl -sf -X POST "http://localhost:$LINKY_JOURNEY_BANK_PORT/transfers" -H 'content-type: application/json' \
      -d "{\"amountCzk\":${2:?czk},\"vs\":\"${3:?variable symbol}\"}"
    echo
    ;;
  bitcoin) bash "$root/scripts/bitcoin-regtest.sh" "$@" ;;
  *) sed -n '2,/^set -euo/p' "$0" | sed '$d; s/^# \{0,1\}//' ;;
esac
