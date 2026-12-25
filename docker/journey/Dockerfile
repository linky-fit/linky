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
# Non-empty also builds it with the Playwright hooks into dist-hooked, which the benchmark seeds wallets through.
ARG EXPO_HOOKED
# The app's build script with Metro's worker pool capped, as in docker/linky-web/Dockerfile.
# Metro caches transforms across exports, so each export starts from an empty cache to inline its own EXPO_PUBLIC_E2E.
RUN build() { ./node_modules/.bin/expo export --platform web --max-workers 3 && bun run build:shell && bun run build:sw; }; \
    if [ -n "$EXPO_APP" ]; then \
      apk add --no-cache nodejs && cd "$EXPO_APP" && \
      export EXPO_PUBLIC_ALLOW_INSECURE_LOCALHOST_RELAYS="$VITE_ALLOW_INSECURE_LOCALHOST_RELAYS" \
        EXPO_PUBLIC_NOSTR_RELAYS="$VITE_NOSTR_RELAYS" \
        EXPO_PUBLIC_NOSTR_SEARCH_RELAYS="$VITE_NOSTR_SEARCH_RELAYS" \
        EXPO_PUBLIC_EVOLU_SERVER_URLS="$VITE_EVOLU_SERVER_URLS" \
        EXPO_PUBLIC_MAIN_MINT_URL="$VITE_MAIN_MINT_URL" \
        EXPO_PUBLIC_NPUB_CASH_SERVER_URL="$VITE_NPUB_CASH_SERVER_URL" \
        EXPO_PUBLIC_NPUB_CASH_UPSTREAM_URL="$VITE_NPUB_CASH_UPSTREAM_URL" \
        EXPO_PUBLIC_PUSH_SERVER_URL="$VITE_PUSH_SERVER_URL" \
        EXPO_PUBLIC_BLOSSOM_SERVER_URL="$VITE_BLOSSOM_SERVER_URL" \
        EXPO_PUBLIC_ONCHAIN_OPERATOR_NPUB="$VITE_ONCHAIN_OPERATOR_NPUB" && \
      if [ -n "$EXPO_HOOKED" ]; then \
        (export EXPO_PUBLIC_E2E=1 && build) && mv dist dist-hooked && rm -rf /tmp/metro-*; \
      fi && \
      export EXPO_PUBLIC_E2E="$VITE_E2E" && build; \
    fi

EXPOSE 80
CMD ["./node_modules/.bin/vite", "preview", "--host", "0.0.0.0", "--port", "80", "--strictPort"]
