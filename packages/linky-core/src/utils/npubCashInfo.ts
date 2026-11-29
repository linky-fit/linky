import type { JsonValue } from "../types/json";
import {
  getOwnLightningAddressFromUsername,
  normalizeOwnLightningUsername,
} from "./npubCashUsernameClaim";
import { asNonEmptyString, asRecord } from "./validation";

interface NpubCashProfileInfo {
  mintUrl: string | null;
  ownedLightningAddresses: string[];
}

/** Reads `GET /api/v2/user/info`: `{ data: { user: { name?, mintUrl } } }`. */
export const parseNpubCashProfileInfo = (
  value: JsonValue,
): NpubCashProfileInfo => {
  const user = asRecord(asRecord(asRecord(value)?.data)?.user);
  const mintUrl = asNonEmptyString(user?.mintUrl) ?? null;
  const username =
    normalizeOwnLightningUsername(asNonEmptyString(user?.name) ?? "") || null;

  const ownedLightningAddresses = username
    ? [getOwnLightningAddressFromUsername(username)]
    : [];

  return {
    mintUrl,
    ownedLightningAddresses,
  };
};
