import type { OwnerId } from "@linky-fit/linksync";
import {
  readPendingEvoluWipe as readPendingEvoluWipeFrom,
  writePendingEvoluWipe as writePendingEvoluWipeTo,
  type PendingEvoluWipe,
} from "@linky-fit/linky-core/lib/evoluWipe";
import { localStorageKv } from "@linky-fit/linky/platform/browserStorage.web";

export * from "@linky-fit/linky/platform/browserStorage.web";

export {
  EVOLU_WIPE_PENDING_STORAGE_KEY,
  type PendingEvoluWipe,
} from "@linky-fit/linky-core/lib/evoluWipe";

/** Persists a pending local wipe bound to `ownerId`; returns false if storage refused the write. */
export const writePendingEvoluWipe = (ownerId: OwnerId): boolean =>
  writePendingEvoluWipeTo(localStorageKv, ownerId);

export const readPendingEvoluWipe = (): PendingEvoluWipe | null =>
  readPendingEvoluWipeFrom(localStorageKv);
