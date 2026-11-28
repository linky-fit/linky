import { bip39MnemonicToSeed } from "@linky-fit/identity";
import { Bip39Seed, Restore, runLinkshu } from "@linky-fit/linkshu";
import { Effect } from "effect";
import { migrateLegacyCashuLocalState } from "../../app/migrations/linkshuStorageMigration";
import { linkshuAppInspector } from "@linky-fit/linky-core/inspector/linkshuInspector";
import { localStorageKeyValueStore } from "./localStorageKeyValueStore";

/**
 * Runs linkshu `Restore.wipeSeedBoundState` over the app's KeyValueStore:
 * every deterministic counter, restore cursor, and counter lease is removed,
 * because those describe positions in a derivation tree only one seed can
 * reproduce. Must run whenever the cashu mnemonic is replaced or cleared;
 * linkshu owns which keys are seed-bound. Failures are logged, not thrown —
 * identity persistence must not fail over wallet diagnostics, and when
 * storage itself is unavailable there is no stale state to outlive it.
 */
export const wipeLinkshuSeedBoundState = async (
  mnemonic: string,
): Promise<void> => {
  // Migrate first so the wipe also clears counters bound to the old seed.
  // Only this prologue has a removal gate in app/migrations/AGENTS.md; the wipe function stays.
  migrateLegacyCashuLocalState();
  try {
    await runLinkshu(
      {
        bip39Seed: Bip39Seed.make(
          await Effect.runPromise(bip39MnemonicToSeed(mnemonic)),
        ),
        keyValueStore: localStorageKeyValueStore,
        inspector: linkshuAppInspector,
      },
      Effect.flatMap(Restore, (restore) => restore.wipeSeedBoundState),
    );
  } catch (error) {
    console.warn("[linky] linkshu seed-bound state wipe failed", error);
  }
};
