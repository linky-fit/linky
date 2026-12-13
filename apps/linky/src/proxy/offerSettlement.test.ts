import { makeIdentity } from "@linky-fit/linkstr/testing";
import { memoryKv } from "@linky-fit/linky-core/testing/appRegistry";
import { createLinkyBankPaymentOfferEvent } from "@linky-fit/linky-core/testing/bankPaymentOfferEvent";
import type { LocalNostrMessage } from "@linky-fit/linky-core/types/appTypes";
import { describe, expect, it, vi } from "vitest";
import { makeOfferSettlement } from "./offerSettlement";

const [me, peer] = [makeIdentity(), makeIdentity()];

const paidRow = (offerId: string): LocalNostrMessage => ({
  contactId: "contact-peer",
  content: createLinkyBankPaymentOfferEvent({
    amountText: "250 CZK",
    clientId: `${offerId}-bank_paid`,
    createdAt: 1_800_000_000,
    offerId,
    offererPublicKey: me.pubkey,
    recipientPublicKey: me.pubkey,
    senderPublicKey: peer.pubkey,
    status: "bank_paid",
  }).content,
  createdAtSec: 1_800_000_000,
  direction: "in",
  id: `bank-payment-offer:contact-peer:${offerId}`,
  pubkey: peer.pubkey,
  rumorId: null,
  wrapId: "wrap-1",
});

const setup = () => {
  const { items, kv } = memoryKv();
  const s = makeOfferSettlement(kv);
  const wait: Array<(ok: boolean) => void> = [];
  const relay = vi.fn(() => new Promise<boolean>((r) => wait.push(r)));
  const pub = s.recordingDebit(relay);
  const debit = vi.fn(async () => {});
  const pay = vi.fn(async (m: LocalNostrMessage) => {
    await debit();
    await pub(m, "settled");
  });
  return {
    debit,
    items,
    relay,
    release: () => wait.splice(0).forEach((r) => r(true)),
    settle: (id: string) => s.settle(paidRow(id), pay, pub),
  };
};

describe("settling a proxy payment offer", () => {
  it("pays once while detail settlement is still at the mint", async () => {
    const { debit, release, settle } = setup();
    let minted = () => {};
    debit.mockImplementationOnce(() => new Promise<void>((r) => (minted = r)));
    const a = settle("offer-1");
    const b = settle("offer-1");
    minted();
    await vi.waitFor(() => expect(debit).toHaveBeenCalled());
    release();
    await a;
    release();
    await b;
    expect(debit).toHaveBeenCalledOnce();
  });

  it("only re-publishes settled when already debited", async () => {
    const { debit, items, relay, release, settle } = setup();
    relay.mockRejectedValueOnce(new Error("relay down"));
    await expect(settle("offer-1")).rejects.toThrow("relay down");
    expect(items.get("linky.proxyPaymentDebited.offer-1")).toBe("1");
    const again = settle("offer-1");
    await vi.waitFor(() => expect(relay).toHaveBeenCalledTimes(2));
    release();
    await again;
    expect(debit).toHaveBeenCalledOnce();
  });

  it("retries after pre-debit failure and settles other offers meanwhile", async () => {
    const { debit, items, release, settle } = setup();
    debit.mockRejectedValueOnce(new Error("mint down"));
    await expect(settle("offer-1")).rejects.toThrow("mint down");
    expect(items.size).toBe(0);
    const both = Promise.all([settle("offer-1"), settle("offer-2")]);
    await vi.waitFor(() => expect(debit).toHaveBeenCalledTimes(3));
    release();
    await both;
  });
});
