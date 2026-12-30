import { bankPaymentDebitKey } from "@linky-fit/linky-core/lib/bankPaymentOfferStorage";
import type { KeyValuePort } from "@linky-fit/linky-core/platform/ports";
import type { LocalNostrMessage } from "@linky-fit/linky-core/types/appTypes";
import { decodeBankPaymentOffer } from "@linky-fit/proxy-payment";

type PublishSettled = (
  message: LocalNostrMessage,
  status: "settled",
) => Promise<boolean>;

const offerIdOf = (message: LocalNostrMessage) =>
  decodeBankPaymentOffer(message.content)?.offerId ?? null;

/**
 * Settles each proxy payment offer once across every screen that can settle
 * it. A call for an offer whose settlement is running does nothing, and an
 * offer whose payer was already paid on this device only gets `settled`
 * published again.
 */
export const makeOfferSettlement = (kv: KeyValuePort) => {
  const running = new Set<string>();
  return {
    /** Wraps the `settled` publish so the payer's payment is recorded before it goes out. */
    recordingDebit:
      (publish: PublishSettled): PublishSettled =>
      (message, status) => {
        const offerId = offerIdOf(message);
        if (offerId !== null) kv.trySetItem(bankPaymentDebitKey(offerId), "1");
        return publish(message, status);
      },
    settle: async (
      message: LocalNostrMessage,
      payAndPublish: (
        message: LocalNostrMessage,
        onSending: () => void,
      ) => Promise<void>,
      publish: PublishSettled,
    ): Promise<void> => {
      const offerId = offerIdOf(message);
      if (offerId === null || running.has(offerId)) return;
      running.add(offerId);
      try {
        const key = bankPaymentDebitKey(offerId);
        const previous = kv.getItem(key);
        if (previous === "1") {
          await publish(message, "settled");
          return;
        }
        // Once the mint call starts, a crash leaves the outcome uncertain.
        if (previous !== null) throw new Error("Unresolved reimbursement");
        await payAndPublish(message, () => {
          if (!kv.trySetItem(key, "pending"))
            throw new Error("Reimbursement storage unavailable");
        });
      } finally {
        running.delete(offerId);
      }
    },
  };
};
