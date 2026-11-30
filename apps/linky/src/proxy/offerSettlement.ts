import type { KeyValuePort } from "@linky-fit/linky-core/platform/ports";
import type { LocalNostrMessage } from "@linky-fit/linky-core/types/appTypes";
import { decodeBankPaymentOffer } from "@linky-fit/proxy-payment";

type PublishSettled = (
  message: LocalNostrMessage,
  status: "settled",
) => Promise<boolean>;

const debitedKey = (offerId: string) => `linky.proxyPaymentDebited.${offerId}`;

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
        if (offerId !== null) kv.trySetItem(debitedKey(offerId), "1");
        return publish(message, status);
      },
    settle: async (
      message: LocalNostrMessage,
      payAndPublish: (message: LocalNostrMessage) => Promise<void>,
      publish: PublishSettled,
    ): Promise<void> => {
      const offerId = offerIdOf(message);
      if (offerId === null || running.has(offerId)) return;
      running.add(offerId);
      try {
        if (kv.getItem(debitedKey(offerId)) === null)
          await payAndPublish(message);
        else await publish(message, "settled");
      } finally {
        running.delete(offerId);
      }
    },
  };
};
