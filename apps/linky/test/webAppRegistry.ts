import { createEvoluDeps, createRun } from "@evolu/web";
import bundledRelays from "@linky-fit/linky-site/recommended-relays.json";
import { KeyValueStore } from "@linky-fit/linkshu";
import {
  makeIdentitySecrets,
  type PlatformPorts,
  type SessionState,
  type WalletPort,
  wipeLinkshuSeedBoundState,
} from "@linky-fit/linky-core/platform";
import { makeAppRegistry } from "@linky-fit/linky-core/registry";
import { openSessionEvolu } from "@linky-fit/linky-core/state/session";
import {
  memoryKv,
  signedInSession,
  testPlatformPorts as memPorts,
} from "@linky-fit/linky-core/testing/index";
import { RecommendedRelayLists } from "@linky-fit/linky-core/utils";
import { Layer, Schema } from "effect";
import type { AtomRegistry } from "effect/reactivity";
import {
  browserLeaseLocks,
  localStorageKv,
  makeLocalStorageKeyValueStore,
  migrateLegacyCashuLocalState,
  withTabLockIfFree,
} from "../src/platform/browserStorage.web";
import { deviceSecretStore } from "../src/platform/storage";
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
