import type { OperationStatus } from "@linky-fit/linkshu";
import {
  activeNostrIdentityId,
  ContactId,
  createId,
  directConversationIdFor,
  laneOwnerFromMnemonic,
  linkyScopes,
  makeRecurringPaymentsRepository,
  mergeShardRows,
  type LinkyScope,
  type LinkyTable,
  type Owner,
} from "@linky-fit/linksync";
import {
  createEvoluShardDb,
  LinkyEvoluSchema,
} from "@linky-fit/linksync/evolu";
import { RegistryContext, useAtomValue } from "@linky-fit/linkstr-react";
import {
  seedAccountHistory,
  type AccountHistory,
  type SeededAccountSummary,
} from "@linky-fit/linky-core/e2e/seedAccountHistory";
import {
  seedCashuHistory,
  type CashuHistory,
} from "@linky-fit/linky-core/e2e/seedCashuHistory";
import {
  isInspectorChannel,
  type CollectedInspectorRow,
} from "@linky-fit/linky-core/inspector/inspectorRows";
import { recurringPaymentUpdate } from "@linky-fit/linky-core/lib/recurringPaymentStore";
import { useWalletInventory } from "@linky-fit/linky-core/react/wallet/useWalletInventory";
import {
  evoluAtom,
  type OpenedEvolu,
} from "@linky-fit/linky-core/state/session/evolu";
import { currentNpubAtom } from "@linky-fit/linky-core/state/session/session";
import {
  readLinkyStore,
  setMessagesRotation,
} from "@linky-fit/linky-core/state/session/store";
import {
  editPatch,
  readRecurringPaymentOrder,
} from "@linky-fit/recurring-payment";
import { Effect } from "effect";
import type { AtomRegistry } from "effect/reactivity";
import { router } from "expo-router";
import { useContext, useEffect } from "react";
import { appInspector } from "../inspector/appInspector";
import { readDeviceSalt } from "../navigation/deviceSalt";
import { legacyHashRedirect } from "../navigation/legacyHash";
import { openTab } from "../navigation/navigate";
import { isTab } from "../navigation/routes";
import { localStorageKv } from "../platform/browserStorage.web";
import { appConfig } from "../platform/config";
import {
  browserLeaseLocks,
  makeLocalStorageKeyValueStore,
} from "../platform/linkshuStore.web";
import { e2eBeaconFeed } from "./beaconFeed";

type Row = Readonly<Record<string, unknown>>;

export interface E2eMelt {
  readonly status: OperationStatus;
  readonly quoteId: string | null;
  readonly heldProofs: number;
}

export interface LinkyExpoE2eHooks {
  readonly hydrated: () => Promise<boolean>;
  readonly shardRows: (
    scope: string,
    table: string,
  ) => Promise<ReadonlyArray<Row>>;
  readonly shardOwnerId: (scope: string, index: number) => Promise<string>;
  readonly syncOwnerIds: () => Promise<ReadonlyArray<string>>;
  readonly appOwnerId: () => Promise<string>;
  readonly useOwners: (
    mnemonics: ReadonlyArray<string>,
  ) => ReadonlyArray<string>;
  readonly upsert: (table: string, row: Row, ownerId: string) => Promise<void>;
  readonly createId: () => string;
  readonly forget: () => Promise<
    ReadonlyArray<{ readonly scope: string; readonly index: number }>
  >;
  readonly setMessagesRotation: (enabled: boolean) => void;
  readonly directConversationIdFor: (contactId: string) => string;
  readonly activeNostrIdentityId: string;
  readonly makeRecurringDue: (id: string, atSec: number) => Promise<void>;
  readonly seedCashuHistory: (history: CashuHistory) => Promise<number>;
  readonly seedAccountHistory: (
    history: AccountHistory,
  ) => Promise<SeededAccountSummary>;
  readonly shellMounts: () => number;
  readonly melts: () => ReadonlyArray<E2eMelt>;
  readonly npub: () => string | null;
  readonly routePath: (route: string) => string | null;
  readonly navigate: (route: string) => void;
  readonly beacon: typeof e2eBeaconFeed;
  readonly tryAcquireLease: (
    key: string,
    ttlMs: number,
  ) => Promise<string | null>;
  readonly inspectorRows: (filter?: {
    readonly channel?: string;
    readonly tag?: string;
  }) => ReadonlyArray<CollectedInspectorRow>;
}

declare global {
  interface Window {
    __linkyE2E?: LinkyExpoE2eHooks;
  }
}

let shellMounts = 0;
let melts: ReadonlyArray<E2eMelt> = [];
let npub: string | null = null;
let registry: AtomRegistry.AtomRegistry | null = null;

const isScope = (s: string): s is LinkyScope => s in linkyScopes;
const isShardTable = (s: LinkyScope, t: string): t is LinkyTable =>
  linkyScopes[s].tables.some((k) => k === t);

const routePath = (route: string): string | null =>
  legacyHashRedirect(
    `${window.location.origin}/#${route}`,
    readDeviceSalt(localStorageKv),
  )?.slice(1) ?? null;

const makeE2eHooks = (): LinkyExpoE2eHooks => {
  const reg = () => {
    if (registry === null) throw new Error("The app has not booted");
    return registry;
  };
  const opened = (): OpenedEvolu => {
    const e = reg().get(evoluAtom);
    if (e === null) throw new Error("No Evolu database while signed out");
    return e;
  };
  const store = () => readLinkyStore(reg());
  let shardDb: ReturnType<typeof createEvoluShardDb> | null = null;
  const db = () => {
    const { evolu, run, hasEvoluRelay } = opened();
    return (shardDb ??= createEvoluShardDb(evolu, {
      syncState: run.deps.syncState,
      hasEvoluRelay,
    }));
  };
  const owners = new Map<string, Owner>();
  const ownerOf = (id: string): Owner => {
    const { appOwner } = opened().evolu;
    const owner = id === appOwner.id ? appOwner : owners.get(id);
    if (owner === undefined) throw new Error(`unknown owner ${id}`);
    return owner;
  };

  return {
    shellMounts: () => shellMounts,
    melts: () => melts,
    npub: () => npub,
    routePath,
    navigate: (route) => {
      const path = routePath(route);
      if (path === null) throw new Error(`#${route} opens no path`);
      if (window.location.pathname === `/${path}`) return;
      if (isTab(path)) openTab(path, true);
      else router.push(`/${path}`);
    },
    tryAcquireLease: (key, ttlMs) =>
      Effect.runPromise(
        makeLocalStorageKeyValueStore(browserLeaseLocks(), () =>
          Promise.resolve(() => {}),
        ).tryAcquireLease(key, ttlMs),
      ),
    inspectorRows: ({ channel, tag } = {}) =>
      appInspector.store
        .query(isInspectorChannel(channel) ? { channel } : {})
        .rows.filter((r) => tag === undefined || r.tag === tag),
    beacon: e2eBeaconFeed,
    hydrated: async () =>
      registry !== null && Effect.runPromise((await store()).hydrated),
    shardRows: async (scope, table) => {
      if (!isScope(scope)) throw new Error(`unknown scope ${scope}`);
      if (!isShardTable(scope, table))
        throw new Error(`${table} is not in scope ${scope}`);
      const shards = await Effect.runPromise(
        (await store()).visibleShards(scope),
      );
      const rows = await Effect.runPromise(db().readTable(table));
      return mergeShardRows(
        rows,
        new Map(shards.map((s) => [s.owner.id, s.index])),
      )
        .filter((r) => r.isDeleted !== 1)
        .map((r) => Object.fromEntries(Object.entries(r)));
    },
    shardOwnerId: async (scope, index) => {
      if (!isScope(scope)) throw new Error(`unknown scope ${scope}`);
      const owner = (await store()).shardOwner(scope, index);
      owners.set(owner.id, owner);
      return owner.id;
    },
    syncOwnerIds: async () =>
      (await Effect.runPromise((await store()).syncOwners())).map((o) => o.id),
    appOwnerId: () => Promise.resolve(opened().evolu.appOwner.id),
    useOwners: (mnemonics) =>
      mnemonics.map((m) => {
        const owner = laneOwnerFromMnemonic(m);
        if (owner === null) throw new Error("not a mnemonic");
        owners.set(owner.id, owner);
        opened().evolu.useOwner(owner);
        return owner.id;
      }),
    upsert: (table, row, ownerId) =>
      new Promise((resolve, reject) => {
        if (!(table in LinkyEvoluSchema))
          return reject(new Error(`unknown table ${table}`));
        const { evolu } = opened();
        Reflect.apply(evolu.upsert, evolu, [
          table,
          row,
          { owner: ownerOf(ownerId), onSuccess: resolve, onError: reject },
        ]);
      }),
    createId: () => createId(),
    forget: async () => [
      ...(await Effect.runPromise((await store()).forget())),
    ],
    setMessagesRotation,
    directConversationIdFor: (contactId) => {
      const d = ContactId.fromUnknown(contactId);
      return d.ok ? directConversationIdFor(d.value) : "";
    },
    activeNostrIdentityId,
    makeRecurringDue: async (id, atSec) => {
      const payments = makeRecurringPaymentsRepository(await store());
      const order = (await Effect.runPromise(payments.all))
        .map(readRecurringPaymentOrder)
        .find((c) => c?.id === id);
      if (!order) throw new Error(`unknown recurring payment ${id}`);
      await Effect.runPromise(
        payments.update(order.id, {
          anchorAtSec: atSec,
          ...recurringPaymentUpdate(editPatch(order, atSec)),
        }),
      );
    },
    seedCashuHistory: async (h) =>
      seedCashuHistory(await store(), db().mutate, h),
    seedAccountHistory: async (h) =>
      seedAccountHistory(await store(), db().mutate, h),
  };
};

if (appConfig.isE2e) window.__linkyE2E = makeE2eHooks();

export const useShellMountCount = (): void =>
  useEffect(() => {
    if (appConfig.isE2e) shellMounts += 1;
  }, []);

const useRegistryObserver = (): void => {
  const current = useContext(RegistryContext);
  useEffect(() => {
    registry = current;
    return () => {
      registry = null;
    };
  }, [current]);
};
export const useE2eRegistry: () => void = appConfig.isE2e
  ? useRegistryObserver
  : () => {};

const useMeltsObserver = (): void => {
  const { operations, unspentProofs } = useWalletInventory();
  useEffect(() => {
    melts = operations
      .filter(({ kind }) => kind === "melt")
      .map(({ id, status, quoteId }) => ({
        status,
        quoteId,
        heldProofs: unspentProofs.filter(
          (p) => p.state === "held" && p.operationId === id,
        ).length,
      }));
  }, [operations, unspentProofs]);
};
export const useE2eMelts: () => void = appConfig.isE2e
  ? useMeltsObserver
  : () => {};

const useNpubObserver = (): void => {
  const current = useAtomValue(currentNpubAtom);
  useEffect(() => {
    npub = current;
  }, [current]);
};
export const useE2eNpub: () => void = appConfig.isE2e
  ? useNpubObserver
  : () => {};
