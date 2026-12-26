import type { AppOwner } from "@evolu/common";
import {
  createShardStore,
  type BackgroundSubscribeBatch,
  type ShardDb,
  type ShardStore,
  type ShardRetention,
  type StoreTrace,
} from "../core";
import type { LinkyDbSchema } from "./schema";
import { linkyScopes, type LinkyScope, type LinkyScopes } from "./scopes";

export type LinkyStore = ShardStore<LinkyDbSchema, LinkyScopes>;

export const createLinkyStore = (
  db: ShardDb<LinkyDbSchema>,
  appOwner: AppOwner,
  options: {
    readonly scopes?: LinkyScopes;
    readonly retention?: ShardRetention;
    readonly holdWritesUntilHydrated?: boolean;
    readonly backgroundSubscribe?: BackgroundSubscribeBatch;
    readonly restoreFirst?: ReadonlyArray<LinkyScope>;
    readonly onTrace?: (trace: StoreTrace) => void;
  } = {},
): LinkyStore =>
  createShardStore<LinkyDbSchema, LinkyScopes>({
    db,
    omitNullOnCopy: (table, column) =>
      (table === "cashuOperation" && column === "receivedAtSec") ||
      column === "label",
    appOwner,
    scopes: options.scopes ?? linkyScopes,
    ...(options.retention ? { retention: options.retention } : {}),
    holdWritesUntilHydrated: options.holdWritesUntilHydrated ?? false,
    ...(options.backgroundSubscribe
      ? { backgroundSubscribe: options.backgroundSubscribe }
      : {}),
    ...(options.restoreFirst ? { restoreFirst: options.restoreFirst } : {}),
    ...(options.onTrace ? { onTrace: options.onTrace } : {}),
  });
