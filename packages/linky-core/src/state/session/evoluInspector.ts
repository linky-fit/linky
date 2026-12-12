import type { OwnerId } from "@linky-fit/linksync";
import type { LinkyEvoluEvent } from "@linky-fit/linksync/evolu";
import { diagLinksyncEvent } from "../../diagnostics/evoluDiagnostics";
import {
  getInspectorEmissionEnabled,
  reportInspectorRows,
} from "../../inspector/inspector";
import { getUnknownErrorMessage } from "../../utils/unknown";
import { logApp } from "../platform";
const SLOW_WRITE_MS = 250;
const emitSync = (
  tag: string,
  summary: string,
  payload: unknown,
  links: Record<string, string | string[]> = {},
) => {
  if (getInspectorEmissionEnabled())
    reportInspectorRows([
      { at: Date.now(), channel: "evolu.sync", tag, summary, links, payload },
    ]);
};
export const reportShardsSubscribed = (
  reason: "boot" | "rotation" | "background" | "forget",
  owners: readonly OwnerId[],
): void =>
  emitSync(
    "ShardsSubscribed",
    `Syncing the app owner and ${owners.length - 1} shards`,
    { reason, owners: owners.length },
    { owner: [...owners] },
  );
export const reportLinkyEvoluEvent = (e: LinkyEvoluEvent): void => {
  diagLinksyncEvent(e);
  if (!getInspectorEmissionEnabled()) return;
  switch (e._tag) {
    case "UserRelaysMigrated":
      return logApp(
        "evolu.userServersMigrated",
        "Kept the configured Evolu servers that are not recommended",
        {
          legacyServerUrls: [...e.legacyServerUrls],
          defaultsRemoved: e.defaultsRemoved,
          isExistingInstall: e.isExistingInstall,
        },
      );
    case "ShardPointerRepairFailed":
      return logApp(
        "evolu.shardPointerRepairFailed",
        "Moving reset shard pointers back up failed",
        { error: getUnknownErrorMessage(e.error, "unknown") },
      );
    case "ShardsSubscribed":
      return reportShardsSubscribed(e.reason, e.owners);
    case "OwnerSyncFailed":
      return emitSync(
        "OwnerSyncFailed",
        `An Evolu relay failed the owner's sync with ${e.error}`,
        { ownerId: e.ownerId, error: e.error },
        { owner: e.ownerId },
      );
    case "ShardRotated":
      return emitSync(
        "ShardRotated",
        `${e.rotation.scope} shard pointer moved to index ${e.rotation.index}`,
        e.rotation,
        { owner: e.owner },
      );
    case "AccountHydrated":
      return emitSync(
        "AccountHydrated",
        `Account data arrived for the app owner and ${e.owners.length - 1} shards`,
        { owners: e.owners.length, sincePageLoadMs: performance.now() },
        { owner: [...e.owners] },
      );
    case "OwnerDeleted":
      return emitSync(
        "OwnerDeleted",
        "Local data for a forgotten shard owner was deleted",
        { ownerId: e.ownerId },
        { owner: e.ownerId },
      );
    case "WriteFailed":
      return emitSync(
        "WriteFailed",
        `Evolu could not store a ${e.write.tables.join(", ")} write of ${e.write.rows} rows`,
        e.write,
        { owner: [...e.write.ownerIds] },
      );
    case "WriteApplied":
      if (e.write.durationMs >= SLOW_WRITE_MS)
        emitSync(
          "WriteSlow",
          `A ${e.write.tables.join(", ")} write of ${e.write.rows} rows took ${e.write.durationMs} ms to apply`,
          e.write,
        );
      return;
    case "ReadSlow":
      return emitSync(
        "ReadSlow",
        `An Evolu ${e.read.table} read of ${e.read.rows} rows took ${e.read.durationMs} ms (query ${e.read.queryMs} ms, map ${e.read.mapMs} ms)`,
        e.read,
      );
    case "ShardPointersRepaired":
      return reportInspectorRows(
        e.repairs.map(({ repair: r, owner }) => ({
          at: Date.now(),
          channel: "evolu.sync",
          tag: "ShardPointerRepaired",
          summary: `${r.scope} shard pointer moved back up from index ${r.from} to ${r.to}`,
          links: { owner },
          payload: r,
        })),
      );
    case "Trace":
      return;
  }
};
