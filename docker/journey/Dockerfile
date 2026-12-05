# syntax=docker/dockerfile:1
# Production builds of the browser apps for `bun run journey`; each compose service serves one with `vite preview`,
# and the Expo build of Linky with its scripts/preview.ts.
# The build context is the tree to build: this checkout, or a release tag's tree for the last-release origins.
ARG BUN_VERSION
FROM oven/bun:${BUN_VERSION}-alpine
WORKDIR /app
COPY . .
RUN --mount=type=cache,target=/root/.bun/install/cache bun install --frozen-lockfile

ARG APPS
# The archive of a tag has no .git for the apps' version screens to read the commit from.
ARG GIT_COMMIT_SHA
# Vite inlines import.meta.env at build time; an ARG is in the environment of the RUN below.
ARG VITE_ALLOW_INSECURE_LOCALHOST_RELAYS
ARG VITE_NOSTR_RELAYS
ARG VITE_NOSTR_SEARCH_RELAYS
ARG VITE_EVOLU_SERVER_URLS
ARG VITE_MAIN_MINT_URL
ARG VITE_NPUB_CASH_SERVER_URL
ARG VITE_NPUB_CASH_UPSTREAM_URL
ARG VITE_PUSH_SERVER_URL
ARG VITE_BLOSSOM_SERVER_URL
ARG VITE_ONCHAIN_OPERATOR_NPUB
ARG VITE_BITCOIN_NETWORK
ARG VITE_ESPLORA_URL
ARG VITE_EXPLORER_URL
ARG VITE_E2E
RUN for app in $APPS; do (cd "$app" && ./node_modules/.bin/vite build) || exit 1; done
# The Expo web build of Linky, from the same endpoints; empty for a tree without apps/linky.
ARG EXPO_APP
RUN if [ -n "$EXPO_APP" ]; then \
      apk add --no-cache nodejs && cd "$EXPO_APP" && \
      EXPO_PUBLIC_ALLOW_INSECURE_LOCALHOST_RELAYS="$VITE_ALLOW_INSECURE_LOCALHOST_RELAYS" \
      EXPO_PUBLIC_NOSTR_RELAYS="$VITE_NOSTR_RELAYS" \
      EXPO_PUBLIC_NOSTR_SEARCH_RELAYS="$VITE_NOSTR_SEARCH_RELAYS" \
      EXPO_PUBLIC_EVOLU_SERVER_URLS="$VITE_EVOLU_SERVER_URLS" \
      EXPO_PUBLIC_MAIN_MINT_URL="$VITE_MAIN_MINT_URL" \
      EXPO_PUBLIC_NPUB_CASH_SERVER_URL="$VITE_NPUB_CASH_SERVER_URL" \
      EXPO_PUBLIC_NPUB_CASH_UPSTREAM_URL="$VITE_NPUB_CASH_UPSTREAM_URL" \
      EXPO_PUBLIC_PUSH_SERVER_URL="$VITE_PUSH_SERVER_URL" \
      EXPO_PUBLIC_BLOSSOM_SERVER_URL="$VITE_BLOSSOM_SERVER_URL" \
      EXPO_PUBLIC_ONCHAIN_OPERATOR_NPUB="$VITE_ONCHAIN_OPERATOR_NPUB" \
      EXPO_PUBLIC_E2E="$VITE_E2E" \
      bun run build; \
    fi
# The benchmark seeds wallets through the Playwright hooks, which the builds under test leave out.
ARG HOOKED_APPS
RUN for app in $HOOKED_APPS; do (cd "$app" && VITE_E2E=1 ./node_modules/.bin/vite build --outDir dist-hooked) || exit 1; done

EXPOSE 80
CMD ["./node_modules/.bin/vite", "preview", "--host", "0.0.0.0", "--port", "80", "--strictPort"]
