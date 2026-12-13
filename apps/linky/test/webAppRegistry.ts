import { createEvoluDeps, createRun } from "@evolu/web";
import bundledRelays from "@linky-fit/linky-site/recommended-relays.json";
import { KeyValueStore } from "@linky-fit/linkshu";
import {
  makeIdentitySecrets,
  wipeLinkshuSeedBoundState,
} from "@linky-fit/linky-core/platform/identitySecrets";
import type {
  PlatformPorts,
  WalletPort,
} from "@linky-fit/linky-core/platform/ports";
import type { SessionState } from "@linky-fit/linky-core/platform/session";
import { makeAppRegistry } from "@linky-fit/linky-core/registry";
import { openSessionEvolu } from "@linky-fit/linky-core/state/session/evolu";
import {
  memoryKv,
  signedInSession,
  testPlatformPorts as memPorts,
} from "@linky-fit/linky-core/testing/appRegistry";
import { RecommendedRelayLists } from "@linky-fit/linky-core/utils/recommendedRelays";
import { Layer, Schema } from "effect";
import type { AtomRegistry } from "effect/reactivity";
import {
  localStorageKv,
  withTabLockIfFree,
} from "../src/platform/browserStorage.web";
import {
  browserLeaseLocks,
  makeLocalStorageKeyValueStore,
} from "../src/platform/linkshuStore.web";
import { migrateLegacyCashuLocalState } from "../src/platform/linkshuStorageMigration.web";
import { deviceSecretStore } from "../src/platform/secretStore";

export { memoryKv, signedInSession };

export const testPlatformPorts = (
  ov: Partial<PlatformPorts> = {},
): PlatformPorts => {
  const mem = memPorts();
  const wallet: WalletPort = {
    keyValueStore: Layer.sync(KeyValueStore, () =>
      makeLocalStorageKeyValueStore(browserLeaseLocks(), () =>
        Promise.resolve(() => {}),
      ),
    ),
    prepareStorage: migrateLegacyCashuLocalState,
  };
  return {
    ...mem,
    config: {
      ...mem.config,
      recommendedRelays: Schema.decodeUnknownSync(RecommendedRelayLists)(
        bundledRelays,
      ),
    },
    kv: localStorageKv,
    secrets: {
      ...mem.secrets,
      ...makeIdentitySecrets({
        store: deviceSecretStore,
        kv: localStorageKv,
        wipeSeedBoundState: (m) => wipeLinkshuSeedBoundState(wallet, m),
      }),
    },
    lifecycle: { ...mem.lifecycle, withTabLockIfFree },
    wallet,
    ...ov,
  };
};
export const memoryKvPorts = (init: Record<string, string> = {}) => {
  const { items, kv } = memoryKv(init);
  return { items, ports: testPlatformPorts({ kv }) };
};
export const makeTestAppRegistry = ({
  ports = testPlatformPorts(),
  session = signedInSession(),
}: { readonly ports?: PlatformPorts; readonly session?: SessionState } = {}) =>
  makeAppRegistry({ ports, session });
export const openTestEvolu = (reg: AtomRegistry.AtomRegistry) =>
  openSessionEvolu(reg, createRun(createEvoluDeps()), { memoryOnly: false });
