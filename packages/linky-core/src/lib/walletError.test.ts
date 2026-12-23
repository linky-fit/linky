import {
  Amount,
  CounterLockTimeout,
  CurrencyUnit,
  InsufficientFunds,
  MintRejected,
  MintUnreachable,
  MintUrl,
  NonNegativeAmount,
  TokenParseFailed,
} from "@linky-fit/linkshu";
import { describe, expect, it } from "vitest";
import {
  installInspectorSink,
  type InspectorRow,
} from "../inspector/inspector";
import {
  mintMoveError,
  storedWalletErrorKey,
  walletError,
} from "./walletError";

const mint = MintUrl.make("https://mint.example");
const rejected = (code: number | null) =>
  new MintRejected({ mint, code, detail: "MintOperationError: nope" });

describe("walletError", () => {
  it.each([
    [
      new TokenParseFailed({ reason: "undecodable", detail: "bad cbor" }),
      "cashuTokenUnreadable",
    ],
    [new MintUnreachable({ mint, detail: null }), "mintNotResponding"],
    [
      new CounterLockTimeout({
        mint,
        unit: CurrencyUnit.make("sat"),
        keysetId: null,
      }),
      "walletBusy",
    ],
    [rejected(11006), "mintAmountLimit"],
    [rejected(20006), "invoiceAlreadyPaid"],
  ] as const)("names the reason of %o", (error, key) => {
    expect(walletError(error, "payNotCompleted").key).toBe(key);
  });

  it.each([rejected(null), rejected(11000), new Error("boom"), null])(
    "blames nobody for %o, whose cause the user cannot act on",
    (error) => {
      expect(walletError(error, "payNotCompleted").key).toBe("payNotCompleted");
    },
  );

  it("keeps the raw detail, whose shortage sizes the next attempt", () => {
    const error = new InsufficientFunds({
      mint,
      required: Amount.make(103),
      available: NonNegativeAmount.make(100),
    });
    expect(walletError(error, "payNotCompleted").message).toBe(
      "Insufficient funds (need 103, have 100)",
    );
  });
});

it("logs a thrown error without its message, which can repeat a service's answer", () => {
  const rows: InspectorRow[] = [];
  installInspectorSink({
    enabled: () => true,
    report: (reported) => void rows.push(...reported),
  });

  walletError(new TypeError("refused k1=sentinel"), "payNotCompleted");

  expect(rows).toHaveLength(1);
  expect(rows[0]?.payload).toEqual({
    error: "TypeError",
    shown: "payNotCompleted",
  });
  expect(JSON.stringify(rows)).not.toContain("sentinel");
});

it("sends the user to their balances when a mint goes silent during a move", () => {
  expect(mintMoveError(new MintUnreachable({ mint, detail: null })).key).toBe(
    "mintMoveFailed",
  );
});

describe("storedWalletErrorKey", () => {
  it.each([
    [null, null],
    [" ", null],
    ['{"_tag":"TokenAlreadySpent"}', "cashuAlreadySpent"],
    ['{"_tag":"MintRejected","code":null}', "cashuAcceptFailed"],
    ["Token already spent", "cashuAcceptFailed"],
  ] as const)("reads %s as %s", (stored, key) => {
    expect(storedWalletErrorKey(stored, "cashuAcceptFailed")).toBe(key);
  });
});
