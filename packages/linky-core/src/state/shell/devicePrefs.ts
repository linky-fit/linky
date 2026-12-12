import {
  SEEN_RECEIPTS_ENABLED_AT_SEC_STORAGE_KEY,
  SHOW_PROFILE_QR_ON_TILT_STORAGE_KEY,
} from "../../utils/constants";
import {
  getInitialSeenReceiptsEnabledAtSec,
  getInitialShowProfileQrOnTiltEnabled,
} from "../../utils/storage";
import { keep, kvSeededAtom } from "../platform";
export const seenReceiptsEnabledAtSecAtom = kvSeededAtom(
  getInitialSeenReceiptsEnabledAtSec,
  // "0" (not key removal) persists off; an absent key re-enables on next launch.
  (kv, sec) =>
    kv.setItem(
      SEEN_RECEIPTS_ENABLED_AT_SEC_STORAGE_KEY,
      sec === null ? "0" : String(sec),
    ),
  { persistSeed: true },
);
export const showProfileQrOnTiltAtom = kvSeededAtom(
  (kv, { device }) =>
    !device.requiresMotionPermission() &&
    getInitialShowProfileQrOnTiltEnabled(kv),
  (kv, on) => kv.setItem(SHOW_PROFILE_QR_ON_TILT_STORAGE_KEY, on ? "1" : "0"),
  { persistSeed: true },
);
export const motionPermissionPendingAtom = keep(false);
