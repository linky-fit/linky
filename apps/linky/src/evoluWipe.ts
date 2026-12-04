import { appOwnerFromMnemonic } from "@linky-fit/linksync";
import {
  type EvoluRun,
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

/** The Evolu run a wipe opens the database on, and how long it may take to open it and to delete it. */
export interface WipeRun {
  readonly run: EvoluRun;
  readonly bound: <T>(work: Promise<T>, step: "open" | "delete") => Promise<T>;
}

const unboundedRun = (): WipeRun => ({
  run: createEvoluRun(),
  bound: (work) => work,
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
  startRun: () => WipeRun = unboundedRun,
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
  const { run, bound } = startRun();
  const evolu = await bound(
    openLinkyEvolu(run, {
      mnemonic,
      relayUrls: [],
      memoryOnly: false,
      // Given a callback, Evolu leaves the one restart to the caller.
      onDatabaseDeleted: () => {
        if (stillPending()) kv.removeItem(EVOLU_WIPE_PENDING_STORAGE_KEY);
      },
    }),
    "open",
  );
  if (toEvoluTransports(relayUrls).length > 0)
    markAwaitingFirstHydration(strictKv(kv), mnemonic);
  // The restart that follows ends this instance with the JS context.
  const deleted = await bound(evolu.deleteDatabase(), "delete");
  if (!deleted.ok)
    throw new Error("Could not clear the local database", {
      cause: deleted.error,
    });
  if (stillPending())
    throw new Error("Could not finish clearing the local database");
  return "restart";
};
