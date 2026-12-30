import { makeIdentity } from "@linky-fit/linkstr/testing";
import { memoryKv } from "@linky-fit/linky-core/testing/appRegistry";

import type { LocalNostrMessage } from "@linky-fit/linky-core/types/appTypes";
import { describe, expect, it, vi } from "vitest";
import { makeOfferSettlement } from "./offerSettlement";

const me = makeIdentity();
const peer = makeIdentity();

/** The offerer's chat row of `offerId` once the payer paid the bank transfer. */
const paidRow = (offerId: string): LocalNostrMessage => ({
  contactId: "contact-peer",
  content: JSON.stringify({
    type: "linky.bank_payment_offer",
    amountText: "250 CZK",
    amountSat: 4200,
    clientId: `${offerId}-bank_paid`,
    createdAt: 1_800_000_000,
    offerId,
    offererPublicKey: me.pubkey,
    recipientPublicKey: me.pubkey,
    senderPublicKey: peer.pubkey,
    status: "bank_paid",
  }),
  createdAtSec: 1_800_000_000,
  direction: "in",
  id: `bank-payment-offer:contact-peer:${offerId}`,
  localOnly: true,
  pubkey: peer.pubkey,
  rumorId: null,
  status: "sent",
  wrapId: "wrap-1",
});

/** The core settlement: pays the payer, then publishes `settled` through `publish`. */
const setup = () => {
  const { items, kv } = memoryKv();
  const settlement = makeOfferSettlement(kv);
  const waiting: Array<(published: boolean) => void> = [];
  const relayAnswers = vi.fn(
    () => new Promise<boolean>((resolve) => waiting.push(resolve)),
  );
  const publish = settlement.recordingDebit(relayAnswers);
  const debit = vi.fn(async () => {});
  const payAndPublish = vi.fn(async (message: LocalNostrMessage) => {
    await debit();
    await publish(message, "settled");
  });
  const settle = (message: LocalNostrMessage) =>
    settlement.settle(message, payAndPublish, publish);
  const release = () => waiting.splice(0).forEach((resolve) => resolve(true));
  return { debit, items, relayAnswers, release, settle };
};

describe("settling a proxy payment offer", () => {
  it("pays once for a tap on the chat card while the detail screen's payment is still at the mint", async () => {
    const { debit, release, settle } = setup();
    let minted = () => {};
    debit.mockImplementationOnce(
      () => new Promise<void>((resolve) => (minted = resolve)),
    );
    const fromDetail = settle(paidRow("offer-1"));
    const fromCard = settle(paidRow("offer-1"));
    minted();
    await vi.waitFor(() => expect(debit).toHaveBeenCalled());
    release();
    await fromDetail;
    release();
    await fromCard;
    expect(debit).toHaveBeenCalledOnce();
  });

  it("requires reconciliation after an interrupted mint call, even on restart", async () => {
    const { kv } = memoryKv();
    const publish = vi.fn(async () => true);
    const pay = vi.fn(async (_: LocalNostrMessage, start: () => void) => {
      start();
      throw new Error("interrupted");
    });
    const attempt = () =>
      makeOfferSettlement(kv).settle(paidRow("offer-1"), pay, publish);
    await expect(attempt()).rejects.toThrow("interrupted");
    await expect(attempt()).rejects.toThrow("Unresolved reimbursement");
    expect(pay).toHaveBeenCalledOnce();
    expect(publish).not.toHaveBeenCalled();
  });

  it("only publishes settled again for an offer whose payer was paid but whose settled never went out", async () => {
    const { debit, items, relayAnswers, release, settle } = setup();
    relayAnswers.mockRejectedValueOnce(new Error("relay down"));
    await expect(settle(paidRow("offer-1"))).rejects.toThrow("relay down");
    expect(items.get("linky.proxyPaymentDebited.offer-1")).toBe("1");

    const again = settle(paidRow("offer-1"));
    await vi.waitFor(() => expect(relayAnswers).toHaveBeenCalledTimes(2));
    release();
    await again;
    expect(debit).toHaveBeenCalledOnce();
  });

  it("pays again after an attempt that failed before any payment, and settles other offers meanwhile", async () => {
    const { debit, items, release, settle } = setup();
    debit.mockRejectedValueOnce(new Error("mint down"));
    await expect(settle(paidRow("offer-1"))).rejects.toThrow("mint down");
    expect(items.size).toBe(0);

    const first = settle(paidRow("offer-1"));
    const second = settle(paidRow("offer-2"));
    await vi.waitFor(() => expect(debit).toHaveBeenCalledTimes(3));
    release();
    await Promise.all([first, second]);
  });
});
