import { appOwnerFromMnemonic } from "@linky-fit/linksync";
import {
  markAwaitingFirstHydration,
  openLinkyEvolu,
  toEvoluTransports,
} from "@linky-fit/linksync/evolu";
import {
  EVOLU_WIPE_PENDING_STORAGE_KEY,
  readPendingEvoluWipe,
} from "@linky-fit/linky-core/lib/evoluWipe";
import type { KeyValuePort } from "@linky-fit/linky-core/platform/ports";
import type { SessionState } from "@linky-fit/linky-core/platform/session";
import { createEvoluRun } from "./platform/evoluRun";

/** A `markAwaitingFirstHydration` target that throws when storage refuses the marker. */
const strictKv = (kv: KeyValuePort) => ({
  getItem: kv.getItem,
  removeItem: kv.removeItem,
  setItem: (key: string, value: string) => {
    if (!kv.trySetItem(key, value))
      throw new Error(
        "Could not persist the hydration guard before clearing local data",
      );
  },
});

/**
 * Deletes the account's local Evolu data the user cleared, before anything
 * opens it; `restart` when it did. Nothing else runs yet, so no wallet work
 * writes into the database meanwhile. A device that syncs with a relay first
 * holds its writes until the account's data is back. A wipe that fails stays
 * pending and the boot fails with its error, which offers a restart.
 */
export const finishPendingEvoluWipe = async (
  kv: KeyValuePort,
  session: SessionState,
  relayUrls: ReadonlyArray<string>,
): Promise<"none" | "restart"> => {
  const pending = readPendingEvoluWipe(kv);
  if (pending === null) return "none";
  const mnemonic =
    session._tag === "SignedIn" ? session.secrets.appMnemonic : null;
  const owner = mnemonic === null ? null : appOwnerFromMnemonic(mnemonic);
  if (session._tag === "SignedOut" || (owner && owner.id !== pending.ownerId)) {
    kv.removeItem(EVOLU_WIPE_PENDING_STORAGE_KEY);
    return "none";
  }
  // Unreadable secrets leave the wipe for a boot that can name the account.
  if (mnemonic === null || owner === null) return "none";
  const stillPending = () => readPendingEvoluWipe(kv)?.token === pending.token;
  const evolu = await openLinkyEvolu(createEvoluRun(), {
    mnemonic,
    relayUrls: [],
    memoryOnly: false,
    // Given a callback, Evolu leaves the one restart to the caller.
    onDatabaseDeleted: () => {
      if (stillPending()) kv.removeItem(EVOLU_WIPE_PENDING_STORAGE_KEY);
    },
  });
  if (toEvoluTransports(relayUrls).length > 0)
    markAwaitingFirstHydration(strictKv(kv), mnemonic);
  // The restart that follows ends this instance with the JS context.
  const deleted = await evolu.deleteDatabase();
  if (!deleted.ok)
    throw new Error("Could not clear the local database", {
      cause: deleted.error,
    });
  if (stillPending())
    throw new Error("Could not finish clearing the local database");
  return "restart";
};
