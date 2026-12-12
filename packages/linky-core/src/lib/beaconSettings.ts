import type { CashIntent } from "@linky-fit/linkstr";
import type { KeyValueStorage } from "@linky-fit/linksync/evolu";
import { Option, Schema } from "effect";

const ENABLED_KEY = "linky.beacon.enabled.v1";
const TRADE_KEY = "linky.beacon.trade.v1";
const INTRO_KEY = "linky.beacon.introSeen.v1";

export const BeaconTrade = Schema.Literals(["buy", "sell", "none"]);
export type BeaconTrade = typeof BeaconTrade.Type;

const StoredTrade = Schema.Literals(["buy", "sell"]);

const writeFlag = (kv: KeyValueStorage, key: string, on: boolean): void =>
  on ? kv.setItem(key, "true") : kv.removeItem(key);

export const readBeaconEnabled = (kv: KeyValueStorage): boolean =>
  kv.getItem(ENABLED_KEY) === "true";

export const writeBeaconEnabled = (
  kv: KeyValueStorage,
  enabled: boolean,
): void => writeFlag(kv, ENABLED_KEY, enabled);

export const readBeaconIntroSeen = (kv: KeyValueStorage): boolean =>
  kv.getItem(INTRO_KEY) === "true";

export const writeBeaconIntroSeen = (kv: KeyValueStorage): void =>
  writeFlag(kv, INTRO_KEY, true);

export const readBeaconTrade = (kv: KeyValueStorage): BeaconTrade =>
  Option.getOrElse(
    Schema.decodeUnknownOption(StoredTrade)(kv.getItem(TRADE_KEY)),
    (): BeaconTrade => "none",
  );

export const writeBeaconTrade = (
  kv: KeyValueStorage,
  trade: BeaconTrade,
): void =>
  trade === "none" ? kv.removeItem(TRADE_KEY) : kv.setItem(TRADE_KEY, trade);

export const beaconTradeOfCashIntent = (
  cash: CashIntent | null,
): BeaconTrade =>
  cash === "offer" ? "buy" : cash === "want" ? "sell" : "none";
