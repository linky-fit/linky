import { wipeLinkshuSeedBoundState as wipeSeedBoundState } from "@linky-fit/linky-core/platform/identitySecrets";
import { migrateLegacyCashuLocalState } from "@linky-fit/linky/platform/linkshuStorageMigration.web";
import { localStorageKeyValueStore } from "./localStorageKeyValueStore";

/** `wipeLinkshuSeedBoundState` over this device's wallet store. */
export const wipeLinkshuSeedBoundState = (mnemonic: string): Promise<void> =>
  wipeSeedBoundState(
    {
      keyValueStore: localStorageKeyValueStore,
      // The prologue migrates first; only it has a removal gate in linky-core/src/react/migrations/AGENTS.md, the wipe stays.
      prepareStorage: migrateLegacyCashuLocalState,
    },
    mnemonic,
  );
