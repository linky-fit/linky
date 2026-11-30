import {
  makeNip98AuthHeader,
  UnixSeconds,
  type NostrSecretKey,
} from "@linky-fit/linkstr";
import { Schema } from "effect";
import { JsonValue } from "../types/json";
import { NPUB_CASH_REQUEST_TIMEOUT_MS } from "./constants";
import { parseNpubCashProfileInfo } from "./npubCashInfo";
import { nowSeconds } from "./time";

/**
 * The bought linky.fit address of the identity `secretKey` signs for, read
 * from its npub.cash account at `serverUrl`; null when it has none. Rejects
 * when the server does not answer with its info.
 */
export const fetchOwnedLightningAddress = async (
  serverUrl: string,
  secretKey: NostrSecretKey,
): Promise<string | null> => {
  const url = `${serverUrl}/api/v2/user/info`;
  const response = await fetch(url, {
    headers: {
      Authorization: makeNip98AuthHeader(
        { url, method: "GET" },
        secretKey,
        UnixSeconds.make(nowSeconds()),
      ),
    },
    signal: AbortSignal.timeout(NPUB_CASH_REQUEST_TIMEOUT_MS),
  });
  if (!response.ok) throw new Error(`npub.cash info: HTTP ${response.status}`);
  const info = parseNpubCashProfileInfo(
    Schema.decodeUnknownSync(JsonValue)(await response.json()),
  );
  return info.ownedLightningAddresses[0] ?? null;
};
