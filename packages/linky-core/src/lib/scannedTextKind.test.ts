import { describe, expect, it } from "vitest";
import { buildCashuToken } from "../testing/cashuToken";
import { scannedTextKind } from "./scannedTextKind";

const NPUB = "npub1kkht6jvgr8mt4844saf80j5jjwyy6fdy90sxsuxt4hfv8pel499s96jvz8";

describe("scannedTextKind", () => {
  it.each([
    [`nostr:${NPUB}`, "npub"],
    [`cashu:${buildCashuToken()}`, "token"],
    ["lnbcrt10u1pjexample", "invoice"],
    ["alice@linky.fit", "lightningAddress"],
    ["LNURL1DP68GURN8GHJ7", "lnurl"],
    ["creqAexample", "paymentRequest"],
    ["SPD*1.0*ACC:CZ5855000000001265098001*AM:100*CC:CZK", "bankPayment"],
    ["bitcoin:bcrt1qxyz?amount=0.001", "bitcoinUri"],
    [
      `nostrconnect://${"a".repeat(64)}?relay=wss%3A%2F%2Fr.example&secret=s`,
      "nostrConnectLogin",
    ],
    ["hello", "unsupported"],
  ])("names %s as %s", (text, kind) => {
    expect(scannedTextKind(text)).toBe(kind);
  });
});
