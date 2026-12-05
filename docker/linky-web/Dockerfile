# Production build of the web app, served for the Playwright suites.
#
# A production build rather than a dev server: it exercises the bundle
# splitting (a bug class that only exists in a real build) and runs effects
# once instead of twice under StrictMode — exactly as for users.
#
# The export inlines EXPO_PUBLIC_* at build time, so these ARGs are the only
# source of the endpoints.

FROM oven/bun:1.4.4-alpine AS deps
WORKDIR /app

# Manifests first so editing source does not bust the dependency layer.
COPY package.json bun.lock ./
COPY patches patches
COPY apps/desktop/package.json apps/desktop/
COPY apps/fazole-app/package.json apps/fazole-app/
COPY apps/fazole-site/package.json apps/fazole-site/
COPY apps/linkshu-cli/package.json apps/linkshu-cli/
COPY apps/native-shell/package.json apps/native-shell/
COPY apps/npubcash-v1/package.json apps/npubcash-v1/
COPY apps/push/package.json apps/push/
COPY apps/onchain-operator/package.json apps/onchain-operator/
COPY apps/linky-site/package.json apps/linky-site/
COPY apps/ui-book/package.json apps/ui-book/
COPY apps/linky/package.json apps/linky/
COPY apps/linky-app/package.json apps/linky-app/
COPY packages/config/package.json packages/config/
COPY packages/identity/package.json packages/identity/
COPY packages/linkauth/package.json packages/linkauth/
COPY packages/linkshu/package.json packages/linkshu/
COPY packages/linksync/package.json packages/linksync/
COPY packages/linkstr/package.json packages/linkstr/
COPY packages/linkstr-react/package.json packages/linkstr-react/
COPY packages/linky-core/package.json packages/linky-core/
COPY packages/domain/package.json packages/domain/
COPY packages/proxy-payment/package.json packages/proxy-payment/
COPY packages/ui/package.json packages/ui/
COPY packages/recurring-payment/package.json packages/recurring-payment/
COPY packages/onchain-transfer/package.json packages/onchain-transfer/
COPY tools/nostr-error-tracker/package.json tools/nostr-error-tracker/
RUN bun install --frozen-lockfile

FROM deps AS build
# The Expo CLI and Metro run on Node.
RUN apk add --no-cache nodejs
# An ARG is in the environment of the RUN below.
ARG EXPO_PUBLIC_ALLOW_INSECURE_LOCALHOST_RELAYS=0
ARG EXPO_PUBLIC_NOSTR_RELAYS
ARG EXPO_PUBLIC_EVOLU_SERVER_URLS
ARG EXPO_PUBLIC_MAIN_MINT_URL
ARG EXPO_PUBLIC_NPUB_CASH_SERVER_URL
ARG EXPO_PUBLIC_NPUB_CASH_UPSTREAM_URL=https://npub.cash
ARG EXPO_PUBLIC_PUSH_SERVER_URL
ARG EXPO_PUBLIC_E2E
COPY . .
WORKDIR /app/apps/linky
# Sourcemaps keep Playwright traces readable. No typecheck here: CI runs it as
# a separate step, off the image-build critical path.
RUN ./node_modules/.bin/expo export --platform web --source-maps \
 && bun run build:shell \
 && bun run build:sw

FROM nginx:alpine
# nginx >= 1.21.2 required: its mime.types maps .wasm to application/wasm,
# without which instantiateStreaming rejects and Evolu never initialises.
COPY --from=build /app/apps/linky/dist /usr/share/nginx/html
COPY docker/linky-web/nginx.conf /etc/nginx/conf.d/default.conf
EXPOSE 80
