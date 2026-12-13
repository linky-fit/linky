import { appOwnerFromMnemonic } from "@linky-fit/linksync";
import {
  markAwaitingFirstHydration,
  openLinkyEvolu,
  toEvoluTransports,
  type EvoluRun,
} from "@linky-fit/linksync/evolu";
import {
  EVOLU_WIPE_PENDING_STORAGE_KEY,
  readPendingEvoluWipe,
} from "@linky-fit/linky-core/lib/evoluWipe";
import type { KeyValuePort } from "@linky-fit/linky-core/platform/ports";
import type { SessionState } from "@linky-fit/linky-core/platform/session";
import { createEvoluRun } from "./platform/evoluRun";

export interface WipeRun {
  readonly run: EvoluRun;
  readonly bound: <T>(work: Promise<T>, step: "open" | "delete") => Promise<T>;
}

const unboundedRun = (): WipeRun => ({
  run: createEvoluRun(),
  bound: (w) => w,
});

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
  if (mnemonic === null || owner === null) return "none";
  const stillPending = () => readPendingEvoluWipe(kv)?.token === pending.token;
  const { run, bound } = startRun();
  const evolu = await bound(
    openLinkyEvolu(run, {
      mnemonic,
      relayUrls: [],
      memoryOnly: false,
      onDatabaseDeleted: () => {
        if (stillPending()) kv.removeItem(EVOLU_WIPE_PENDING_STORAGE_KEY);
      },
    }),
    "open",
  );
  if (toEvoluTransports(relayUrls).length > 0)
    markAwaitingFirstHydration(
      {
        getItem: kv.getItem,
        removeItem: kv.removeItem,
        setItem: (k, v) => {
          if (!kv.trySetItem(k, v))
            throw new Error(
              "Could not persist the hydration guard before clearing local data",
            );
        },
      },
      mnemonic,
    );
  const deleted = await bound(evolu.deleteDatabase(), "delete");
  if (!deleted.ok)
    throw new Error("Could not clear the local database", {
      cause: deleted.error,
    });
  if (stillPending())
    throw new Error("Could not finish clearing the local database");
  return "restart";
};
