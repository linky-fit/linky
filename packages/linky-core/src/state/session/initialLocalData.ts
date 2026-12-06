import { Effect } from "effect";
import { AtomRegistry } from "effect/reactivity";
import {
  contactRowsResultAtom,
  conversationRowsResultAtom,
} from "../contacts/readModel";
import { walletReadModelAtom } from "../linkshu/readModel";
import { allowTestMintsSettingAtom } from "./settings";

/**
 * Warms the local SQLite reads that feed the first screen so the initial paint
 * shows the device's real balance and contacts instead of flashing 0 sats or an
 * empty list. Reads only local data and never waits for the Evolu relay.
 */
export const primeInitialLocalData = async (
  registry: AtomRegistry.AtomRegistry,
): Promise<void> => {
  await Promise.allSettled([
    Effect.runPromise(AtomRegistry.getResult(registry, contactRowsResultAtom)),
    Effect.runPromise(
      AtomRegistry.getResult(registry, conversationRowsResultAtom),
    ),
    Effect.runPromise(AtomRegistry.getResult(registry, walletReadModelAtom)),
    Effect.runPromise(
      AtomRegistry.getResult(registry, allowTestMintsSettingAtom),
    ),
  ]);
};
