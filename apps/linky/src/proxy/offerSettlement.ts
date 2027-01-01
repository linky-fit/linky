import type { BankPaymentOfferStorage } from "@linky-fit/linky-core/lib/bankPaymentOfferStorage";
import type { BankPaymentOffer } from "@linky-fit/proxy-payment";

/** Only an attempt that reserved the debit may send, even if a tab is suspended. */
export async function settleOffer(
  storage: BankPaymentOfferStorage,
  offer: Pick<BankPaymentOffer, "offererPublicKey" | "offerId" | "peer">,
  pay: () => Promise<"enqueued" | "stored" | null>,
  publish: () => Promise<boolean>,
) {
  const { offererPublicKey: owner, offerId, peer } = offer;
  const reserved = await storage.resolution(owner, offerId, (current) => {
    if (current?.payer !== peer || current.status === "canceled") return null;
    if (current.status === "settled") return current;
    return current.status === "selected"
      ? { payer: peer, status: "pending" }
      : null;
  });
  if (!reserved) {
    const current = await storage.resolution(owner, offerId);
    return current?.payer === peer ? "uncertain" : "wrongDevice";
  }
  if (reserved.status === "pending") {
    const outcome = await pay();
    // An interrupted delivery can still reach the peer. Keep the reservation.
    if (outcome === "stored") return "uncertain";
    const updated = await storage.resolution(owner, offerId, (current) =>
      current?.payer === peer && current.status === "pending"
        ? {
            payer: peer,
            status: outcome === "enqueued" ? "settled" : "selected",
          }
        : null,
    );
    if (!updated) return "uncertain";
    if (outcome === null) return "unsent";
  }
  await publish();
  return "settled";
}
