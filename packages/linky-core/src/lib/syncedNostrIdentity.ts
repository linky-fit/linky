import type { NostrIdentityRecord } from "@linky-fit/linksync";
import { trimString } from "../utils/validation";
export interface SyncedNostrIdentity {
  nsec: string;
  npub: string | null;
  source: "custom" | "derived";
  switchedAtSec: number | null;
}
export const toSyncedNostrIdentity = (
  row: NostrIdentityRecord,
): SyncedNostrIdentity | null => {
  const nsec = trimString(row.nsec);
  if (!nsec) return null;
  return {
    nsec,
    npub: trimString(row.npub) || null,
    // Pre-source custom rows lack `source`, so missing means custom.
    source: trimString(row.source) === "derived" ? "derived" : "custom",
    switchedAtSec:
      row.switchedAtSec !== null && row.switchedAtSec > 0
        ? Math.trunc(row.switchedAtSec)
        : null,
  };
};
export const syncedNostrIdentityMatchesLocal = (
  synced: SyncedNostrIdentity,
  local: {
    readonly nsec: string;
    readonly source: "custom" | "derived";
    readonly switchedAtSec: number | null;
  },
): boolean =>
  local.nsec.trim() === synced.nsec &&
  local.source === synced.source &&
  (local.switchedAtSec === synced.switchedAtSec ||
    (!local.switchedAtSec && !synced.switchedAtSec));
