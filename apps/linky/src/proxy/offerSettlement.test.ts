import { BankOfferId } from "@linky-fit/linkstr";
import { makeIdentity } from "@linky-fit/linkstr/testing";
import { memoryKv } from "@linky-fit/linky-core/testing/appRegistry";
import { describe, expect, it, vi } from "vitest";
import { makeKvBankPaymentOfferStorage } from "../platform/kvBankPaymentOfferStorage";
import { settleOffer } from "./offerSettlement";

const owner = makeIdentity().pubkey;
const peer = makeIdentity().pubkey;
const offerId = BankOfferId.make("offer-1");
const offer = { offererPublicKey: owner, peer, offerId };

const setup = async () => {
  const { kv } = memoryKv();
  const storage = makeKvBankPaymentOfferStorage(kv);
  await storage.resolution(owner, offerId, () => ({
    payer: peer,
    status: "selected",
  }));
  const publish = vi.fn(async () => true);
  const pay = vi.fn(
    async (): Promise<"enqueued" | "stored" | null> => "enqueued",
  );
  const attempt = () =>
    settleOffer(makeKvBankPaymentOfferStorage(kv), offer, pay, publish);
  return { attempt, pay, publish };
};

describe("reimbursement recovery", () => {
  it("a definitive mint refusal releases the reservation for another attempt", async () => {
    const { attempt, pay, publish } = await setup();
    pay.mockResolvedValueOnce(null);
    expect(await attempt()).toBe("unsent");
    expect(await attempt()).toBe("settled");
    expect(pay).toHaveBeenCalledTimes(2);
    expect(publish).toHaveBeenCalledOnce();
  });
  it("only retries the final update after a successful debit", async () => {
    const { attempt, pay, publish } = await setup();
    publish.mockRejectedValueOnce(new Error("offline"));
    await expect(attempt()).rejects.toThrow("offline");
    await attempt();
    expect(pay).toHaveBeenCalledOnce();
    expect(publish).toHaveBeenCalledTimes(2);
  });
  it("never pays again after uncertain delivery, even on restart", async () => {
    const { attempt, pay, publish } = await setup();
    pay.mockResolvedValueOnce("stored");
    await attempt();
    expect(await attempt()).toBe("uncertain");
    expect(pay).toHaveBeenCalledOnce();
    expect(publish).not.toHaveBeenCalled();
  });
});
