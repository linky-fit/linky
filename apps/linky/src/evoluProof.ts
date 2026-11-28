import {
  deriveOwnerMnemonicsFromMasterSecret,
  parseOwnerLaneIndex,
  parseSlip39Share,
  recoverMasterSecretFromSlip39Share,
} from "@linky-fit/identity";
import { linkyScopes, type LinkyStore } from "@linky-fit/linksync";
import {
  openLinkyDatabase,
  type EvoluRun,
  type LinkyEvoluEvent,
} from "@linky-fit/linksync/evolu";
import type { SyncState } from "@evolu/common/local-first";
import { Effect } from "effect";
import { createEvoluRun } from "./evoluRun";
import { kv } from "./kv";

/** The Evolu app mnemonic of a SLIP-39 share, derived as the Vite app derives it (meta owner, lane 0). */
export const deriveAppMnemonic = (share: string): Promise<string> =>
  Effect.runPromise(
    Effect.gen(function* () {
      const masterSecret = yield* recoverMasterSecretFromSlip39Share(
        yield* parseSlip39Share(share.trim()),
      );
      const index = yield* parseOwnerLaneIndex(0);
      const [mnemonic] = yield* deriveOwnerMnemonicsFromMasterSecret(
        masterSecret,
        [{ role: "meta", index }],
      );
      if (mnemonic === undefined) throw new Error("No meta owner mnemonic");
      return mnemonic;
    }),
  );

const envRelayList: string = process.env.EXPO_PUBLIC_EVOLU_SERVER_URLS ?? "";
const envRelays = envRelayList
  .split(",")
  .map((url) => url.trim())
  .filter((url) => url.length > 0);

export interface ProofDatabase {
  readonly run: EvoluRun;
  readonly store: LinkyStore;
}

export const openProofDatabase = async (
  mnemonic: string,
  onEvent: (event: LinkyEvoluEvent) => void,
): Promise<ProofDatabase> => {
  const run = createEvoluRun();
  const store = await openLinkyDatabase(run, {
    mnemonic,
    kv,
    envDefaults: envRelays,
    recommended: [],
    scopes: linkyScopes,
    onEvent,
  });
  return { run, store };
};

export const describeSyncState = (state: SyncState | null): string => {
  if (state === null) return "No sync state yet";
  const relays = state.transports.map(
    (transport) => `${transport.label} ${transport.connection.type}`,
  );
  const routes = state.tenants.flatMap((tenant) =>
    tenant.type === "Active"
      ? tenant.owners.flatMap((owner) =>
          owner.type === "Writable" ? owner.routes : [],
        )
      : [],
  );
  const complete = routes.filter((route) => route.completeAt !== null).length;
  return `${relays.join(", ") || "no relay"} · ${complete}/${routes.length} owner routes synced`;
};

/** Tracks the longest gap between timer ticks, i.e. how long the JS thread was blocked. */
export const startStallMonitor = (intervalMs = 16) => {
  let last = performance.now();
  let longest = 0;
  const id = setInterval(() => {
    const now = performance.now();
    longest = Math.max(longest, now - last - intervalMs);
    last = now;
  }, intervalMs);
  return {
    longestMs: () =>
      Math.round(Math.max(longest, performance.now() - last - intervalMs)),
    stop: () => {
      clearInterval(id);
    },
  };
};
