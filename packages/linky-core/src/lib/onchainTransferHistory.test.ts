import { createId, createIdFromString } from "@linky-fit/linksync";
import { describe, expect, it } from "vitest";
import { onchainTransferViewFixture } from "../testing/onchainTransfers";
import { withOnchainTransfers } from "./onchainTransferHistory";
import type { TransactionItem } from "@linky-fit/linky-core/lib/transactionHistory";

const transaction = (
  id: string,
  createdAtSec: number,
  requestId: string | null = null,
  status: TransactionItem["status"] = "ok",
): TransactionItem => ({
  amount: 101_000,
  category: "contacts",
  contactId: "operator-contact",
  createdAtSec,
  details: requestId === null ? null : { requestId },
  direction: "out",
  error: null,
  fee: null,
  hiddenLabelIds: [],
  hiddenReason: null,
  id: createIdFromString<"Transaction">(id),
  isReturned: false,
  method: "cashu_chat",
  mint: null,
  note: null,
  pendingLabel: null,
  label: null,
  status,
  unit: "sat",
});

describe("withOnchainTransfers", () => {
  it("drops the ecash of a transfer, matched by the NUT-18 request id alone", () => {
    const transfer = onchainTransferViewFixture({
      createdAtSec: 10,
      phase: "completed",
    });
    const payment = transaction("payment", 20, transfer.id);
    const sameAmount = transaction("same-amount", 20, "another-request");

    const entries = withOnchainTransfers([payment, sameAmount], [transfer]);

    expect(entries.map((entry) => entry.kind)).toEqual([
      "transaction",
      "onchainTransfer",
    ]);
    expect(entries[0]).toEqual({ kind: "transaction", item: sameAmount });
  });

  it("keeps a transfer's pending or failed ecash visible, so a stuck payment is not paid twice", () => {
    const transfer = onchainTransferViewFixture({
      createdAtSec: 10,
      phase: "readyToSend",
    });
    const pending = transaction("pending", 20, transfer.id, "pending");
    const failed = transaction("failed", 15, transfer.id, "error");

    const entries = withOnchainTransfers([pending, failed], [transfer]);

    expect(entries).toEqual([
      { kind: "transaction", item: pending },
      { kind: "transaction", item: failed },
    ]);
  });

  it.each(["sent", "refunded"] as const)(
    "lists the ecash of a %s transfer, which its row does not stand for",
    (phase) => {
      const transfer = onchainTransferViewFixture({ createdAtSec: 10, phase });
      const payment = transaction("payment", 20, transfer.id);

      expect(withOnchainTransfers([payment], [transfer])[0]).toEqual({
        kind: "transaction",
        item: payment,
      });
    },
  );

  it("lists a second payment of one completed transfer", () => {
    const transfer = onchainTransferViewFixture({
      createdAtSec: 10,
      phase: "completed",
    });
    const second = transaction("second", 30, transfer.id);
    const first = transaction("first", 20, transfer.id);

    expect(withOnchainTransfers([second, first], [transfer])).toEqual([
      { kind: "transaction", item: second },
      { kind: "onchainTransfer", transfer },
    ]);
  });

  it("takes the first payment without a row that covers a send for its ecash", () => {
    const transfer = onchainTransferViewFixture({
      createdAtSec: 10,
      phase: "completed",
    });
    const unrecorded = (id: string, createdAtSec: number, amount: number) => ({
      ...transaction(id, createdAtSec),
      amount,
      method: "cashu_emit",
      details: { fromOperation: true },
    });
    const later = unrecorded("later", 30, 101_000);
    const small = unrecorded("small", 11, 21);
    const earlier = unrecorded("earlier", 5, 101_000);
    const payment = unrecorded("payment", 12, 101_001);
    const others = [later, small, earlier];
    const shown = (ecash: readonly TransactionItem[]) =>
      withOnchainTransfers(ecash, [transfer]).flatMap((entry) =>
        entry.kind === "transaction" ? [entry.item] : [],
      );

    expect(shown([later, payment, small, earlier])).toEqual(others);
    const recorded = transaction("recorded", 12, transfer.id);
    expect(shown([later, recorded, small, earlier])).toEqual(others);

    for (const taken of [payment, recorded]) {
      const returned = { ...taken, isReturned: true };
      expect(shown([later, returned])).toEqual([returned]);
    }

    const second = { ...transfer, id: createId<"OnchainTransfer">() };
    expect(
      withOnchainTransfers([later, payment], [second, transfer]).map(
        ({ kind }) => kind,
      ),
    ).toEqual(["onchainTransfer", "onchainTransfer"]);
  });

  it.each([
    [null, "Payment label"],
    ["Transfer label", "Transfer label"],
  ])("shows a transfer labelled %s as %s", (label, shown) => {
    const transfer = onchainTransferViewFixture({ phase: "completed", label });
    const payment = {
      ...transaction("payment", 20, transfer.id),
      label: "Payment label",
    };
    expect(withOnchainTransfers([payment], [transfer])).toEqual([
      { kind: "onchainTransfer", transfer: { ...transfer, label: shown } },
    ]);
  });
});
