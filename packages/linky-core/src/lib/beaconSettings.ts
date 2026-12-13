import type { CashIntent } from "@linky-fit/linkstr";
import type { KeyValueStorage } from "@linky-fit/linksync/evolu";
import { Option, Schema } from "effect";
const ENABLED_KEY = "linky.beacon.enabled.v1";
const TRADE_KEY = "linky.beacon.trade.v1";
const INTRO_KEY = "linky.beacon.introSeen.v1";
export const BeaconTrade = Schema.Literals(["buy", "sell", "none"]);
export type BeaconTrade = typeof BeaconTrade.Type;
const decodeTrade = Schema.decodeUnknownOption(
  Schema.Literals(["buy", "sell"]),
);
const setFlag = (kv: KeyValueStorage, k: string, on: boolean) =>
  on ? kv.setItem(k, "true") : kv.removeItem(k);
export const readBeaconEnabled = (kv: KeyValueStorage): boolean =>
  kv.getItem(ENABLED_KEY) === "true";
export const writeBeaconEnabled = (kv: KeyValueStorage, on: boolean): void =>
  setFlag(kv, ENABLED_KEY, on);
export const readBeaconIntroSeen = (kv: KeyValueStorage): boolean =>
  kv.getItem(INTRO_KEY) === "true";
export const writeBeaconIntroSeen = (kv: KeyValueStorage): void =>
  setFlag(kv, INTRO_KEY, true);
export const readBeaconTrade = (kv: KeyValueStorage): BeaconTrade =>
  Option.getOrElse(
    decodeTrade(kv.getItem(TRADE_KEY)),
    (): BeaconTrade => "none",
  );
export const writeBeaconTrade = (kv: KeyValueStorage, t: BeaconTrade): void =>
  t === "none" ? kv.removeItem(TRADE_KEY) : kv.setItem(TRADE_KEY, t);
export const beaconTradeOfCashIntent = (
  cash: CashIntent | null,
): BeaconTrade =>
  cash === "offer" ? "buy" : cash === "want" ? "sell" : "none";
