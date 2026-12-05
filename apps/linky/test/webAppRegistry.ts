import { createEvoluDeps, createRun } from "@evolu/web";
import bundledRecommendedRelays from "@linky-fit/linky-site/recommended-relays.json";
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
  testPlatformPorts as memoryPlatformPorts,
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

/** The web build's storage ports over this jsdom page: its local storage, identity secrets, wallet store and bundled relay recommendation; the rest as `linky-core/testing` has it. */
export const testPlatformPorts = (
  overrides: Partial<PlatformPorts> = {},
): PlatformPorts => {
  const memory = memoryPlatformPorts();
  const wallet: WalletPort = {
    keyValueStore: Layer.sync(KeyValueStore, () =>
      makeLocalStorageKeyValueStore(browserLeaseLocks(), () =>
        Promise.resolve(() => {}),
      ),
    ),
    prepareStorage: migrateLegacyCashuLocalState,
  };
  return {
    ...memory,
    config: {
      ...memory.config,
      recommendedRelays: Schema.decodeUnknownSync(RecommendedRelayLists)(
        bundledRecommendedRelays,
      ),
    },
    kv: localStorageKv,
    secrets: {
      ...memory.secrets,
      ...makeIdentitySecrets({
        store: deviceSecretStore,
        kv: localStorageKv,
        wipeSeedBoundState: (mnemonic) =>
          wipeLinkshuSeedBoundState(wallet, mnemonic),
      }),
    },
    lifecycle: { ...memory.lifecycle, withTabLockIfFree },
    wallet,
    ...overrides,
  };
};

/** Ports over a key-value store whose items the test can inspect. */
export const memoryKvPorts = (initial: Record<string, string> = {}) => {
  const { items, kv } = memoryKv(initial);
  return { items, ports: testPlatformPorts({ kv }) };
};

export const makeTestAppRegistry = ({
  ports = testPlatformPorts(),
  session = signedInSession(),
}: {
  readonly ports?: PlatformPorts;
  readonly session?: SessionState;
} = {}) => makeAppRegistry({ ports, session });

/**
 * Opens the session's database the way the boot does; the test mocks
 * `openLinkyEvolu` and `openLinkyStore`, and runs in jsdom, which Evolu's web
 * deps need.
 */
export const openTestEvolu = (registry: AtomRegistry.AtomRegistry) =>
  openSessionEvolu(registry, createRun(createEvoluDeps()), {
    memoryOnly: false,
  });
