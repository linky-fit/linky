import { HANDLED_WRAPS_KEY_PREFIX } from "@linky-fit/linky-core/lib/handledWrapStore";
import { AUTO_ACCEPTED_CASHU_MESSAGES_STORAGE_KEY } from "@linky-fit/linky-core/lib/autoAcceptedCashuMessages";
import { OUTBOX_STORAGE_KEY } from "@linky-fit/linky-core/lib/linkstrConfig";
import {
  PROFILE_PREFIX,
  STATUS_PREFIX,
} from "@linky-fit/linky-core/lib/profileCache";
import { SENT_SEEN_RECEIPTS_KEY_PREFIX } from "@linky-fit/linky-core/lib/sentSeenReceipts";
import { PUBLISHED_STORAGE_PREFIX } from "@linky-fit/linky-core/react/collaboration/listingsSync";
import { LOCAL_PENDING_PAYMENT_TELEMETRY_STORAGE_KEY_PREFIX } from "@linky-fit/linky-core/utils/constants";
import {
  SPD_KEY_PREFIX,
  STAGGER_KEY_PREFIX,
} from "./kvBankPaymentOfferStorage";

/**
 * Keys that hold private data (message plaintext, attachment keys, contacts'
 * pubkeys and profiles, bank details, payment activity) and that a restored
 * app can do without, so they never enter a device backup. Keys a restored
 * app needs to match its restored database or wallet stay backed up.
 */
const DEVICE_ONLY_KEY_PREFIXES: ReadonlyArray<string> = [
  OUTBOX_STORAGE_KEY,
  PROFILE_PREFIX,
  STATUS_PREFIX,
  SENT_SEEN_RECEIPTS_KEY_PREFIX,
  HANDLED_WRAPS_KEY_PREFIX,
  PUBLISHED_STORAGE_PREFIX,
  AUTO_ACCEPTED_CASHU_MESSAGES_STORAGE_KEY,
  LOCAL_PENDING_PAYMENT_TELEMETRY_STORAGE_KEY_PREFIX,
  SPD_KEY_PREFIX,
  STAGGER_KEY_PREFIX,
];

export const isDeviceOnlyKey = (key: string): boolean =>
  DEVICE_ONLY_KEY_PREFIXES.some((prefix) => key.startsWith(prefix));
