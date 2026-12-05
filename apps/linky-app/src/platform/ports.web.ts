import {
  acquireWalletWorkGuard,
  deferPwaUpdateWhile,
} from "@linky-fit/linky/platform/pwaUpdate.web";
import { localStorageKv, withTabLockIfFree } from "../utils/storage";
import { npubCashServers } from "../utils/npubCashServer";
import { lnurlProxyOrigin } from "../lnurlPay";
import { getUnknownErrorMessage } from "@linky-fit/linky-core/utils/unknown";
import { asNonEmptyString } from "@linky-fit/linky-core/utils/validation";
import type {
  PlatformPorts,
  SecretRead,
} from "@linky-fit/linky-core/platform/ports";
import { bundledRecommendedRelays } from "../utils/bundledRecommendedRelays";
import { MAIN_MINT_URL } from "../utils/mint";
import { nostrRelayConfig } from "../utils/nostrRelays";
import { onchainOperator } from "../app/lib/configuredOnchainOperator";
import { getPrimaryBrowserLanguage } from "@linky-fit/linky/platform/browserLanguage.web";
import { readBrowserSecret } from "@linky-fit/linky/platform/secrets.web";
import { requiresDeviceMotionPermission } from "./deviceMotion";
import { isNativePlatform, webTelemetryFacts } from "./runtime";
import { readNativeSecret } from "./secretStorage";
import {
  clearIdentitySecrets,
  adoptIdentitySecrets,
  persistSyncedActiveNostrIdentity,
  readStoredCashuMnemonic,
  writeStoredCashuMnemonic,
} from "./identitySecrets";
import { localStorageKeyValueStore } from "./linkshu/localStorageKeyValueStore";
import { migrateLegacyCashuLocalState } from "@linky-fit/linky/platform/linkshuStorageMigration.web";
import { evoluRelayDefaultsFromEnv } from "@linky-fit/linky-core/platform/appConfig";
import { envEvoluServerUrls, isDevBuild, isE2eBuild } from "./buildEnv";

// Undefined: the shell has no native store, so the localStorage copy is the secret.
const toSecretRead = (value: string | null | undefined): SecretRead => {
  const secret = asNonEmptyString(value);
  return secret === null
    ? { _tag: "Missing" }
    : { _tag: "Found", value: secret };
};

const readSecret = async (key: string): Promise<SecretRead> => {
  if (!isNativePlatform()) return readBrowserSecret(key);
  try {
    return toSecretRead(await readNativeSecret(key));
  } catch (error) {
    return {
      _tag: "Unavailable",
      cause: getUnknownErrorMessage(error, "native secret read failed"),
    };
  }
};

export const makeWebPlatformPorts = (): PlatformPorts => ({
  kv: localStorageKv,
  secrets: {
    read: readSecret,
    readCashuMnemonic: readStoredCashuMnemonic,
    writeCashuMnemonic: writeStoredCashuMnemonic,
    adoptIdentity: adoptIdentitySecrets,
    persistActiveNsec: persistSyncedActiveNostrIdentity,
    clearIdentity: clearIdentitySecrets,
  },
  config: {
    evoluRelayDefaults: evoluRelayDefaultsFromEnv(envEvoluServerUrls),
    isE2e: isE2eBuild,
    isDev: isDevBuild,
    mainMintUrl: MAIN_MINT_URL,
    appVersion: __APP_VERSION__,
    nostrRelays: nostrRelayConfig,
    npubCash: npubCashServers,
    lnurlProxyOrigin: lnurlProxyOrigin(),
    onchainOperator,
    recommendedRelays: bundledRecommendedRelays,
  },
  lifecycle: {
    reload: () => globalThis.location.reload(),
    deferUpdateWhile: deferPwaUpdateWhile,
    acquireWalletWorkGuard,
    withTabLockIfFree,
    isOnline: () =>
      typeof navigator === "undefined" || navigator.onLine !== false,
  },
  device: {
    preferredLanguage: getPrimaryBrowserLanguage,
    requiresMotionPermission: requiresDeviceMotionPermission,
    telemetryFacts: webTelemetryFacts,
  },
  wallet: {
    keyValueStore: localStorageKeyValueStore,
    // Before the seed, so the runtime sees the copied counters. Removal gate in linky-core/src/react/migrations/AGENTS.md.
    prepareStorage: migrateLegacyCashuLocalState,
  },
});
