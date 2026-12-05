import type { CashIntent } from "@linky-fit/linkstr";
import type { KeyValueStorage } from "@linky-fit/linksync/evolu";
import { Option, Schema } from "effect";

const ENABLED_STORAGE_KEY = "linky.beacon.enabled.v1";
const TRADE_STORAGE_KEY = "linky.beacon.trade.v1";
const INTRO_SEEN_STORAGE_KEY = "linky.beacon.introSeen.v1";

export const BeaconTrade = Schema.Literals(["buy", "sell", "none"]);
export type BeaconTrade = typeof BeaconTrade.Type;

const StoredTrade = Schema.Literals(["buy", "sell"]);
const StoredFlag = Schema.Literal("true");

const readFlag = (kv: KeyValueStorage, key: string): boolean =>
  Schema.is(StoredFlag)(kv.getItem(key));

const writeFlag = (kv: KeyValueStorage, key: string, on: boolean): void => {
  if (on) kv.setItem(key, "true");
  else kv.removeItem(key);
};

export const readBeaconEnabled = (kv: KeyValueStorage): boolean =>
  readFlag(kv, ENABLED_STORAGE_KEY);

export const writeBeaconEnabled = (
  kv: KeyValueStorage,
  enabled: boolean,
): void => writeFlag(kv, ENABLED_STORAGE_KEY, enabled);

export const readBeaconIntroSeen = (kv: KeyValueStorage): boolean =>
  readFlag(kv, INTRO_SEEN_STORAGE_KEY);

export const writeBeaconIntroSeen = (kv: KeyValueStorage): void =>
  writeFlag(kv, INTRO_SEEN_STORAGE_KEY, true);

export const readBeaconTrade = (kv: KeyValueStorage): BeaconTrade =>
  Option.getOrElse(
    Schema.decodeUnknownOption(StoredTrade)(kv.getItem(TRADE_STORAGE_KEY)),
    (): BeaconTrade => "none",
  );

export const writeBeaconTrade = (
  kv: KeyValueStorage,
  trade: BeaconTrade,
): void => {
  if (trade === "none") kv.removeItem(TRADE_STORAGE_KEY);
  else kv.setItem(TRADE_STORAGE_KEY, trade);
};

/** Offering cash means buying bitcoin for it; wanting cash means selling. */
export const beaconTradeOfCashIntent = (
  cash: CashIntent | null,
): BeaconTrade =>
  cash === "offer" ? "buy" : cash === "want" ? "sell" : "none";
