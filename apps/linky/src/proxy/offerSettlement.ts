import type { KeyValuePort } from "@linky-fit/linky-core/platform/ports";
import type { LocalNostrMessage } from "@linky-fit/linky-core/types/appTypes";
import { decodeBankPaymentOffer } from "@linky-fit/proxy-payment";

type Pub = (m: LocalNostrMessage, s: "settled") => Promise<boolean>;
const keyOf = (id: string) => `linky.proxyPaymentDebited.${id}`;
const idOf = (m: LocalNostrMessage) =>
  decodeBankPaymentOffer(m.content)?.offerId ?? null;

/** Settles each proxy offer once per device; already-debited offers only re-publish `settled`. */
export const makeOfferSettlement = (kv: KeyValuePort) => {
  const busy = new Set<string>();
  return {
    recordingDebit:
      (pub: Pub): Pub =>
      (m, s) => {
        const id = idOf(m);
        if (id !== null) kv.trySetItem(keyOf(id), "1");
        return pub(m, s);
      },
    settle: async (
      m: LocalNostrMessage,
      pay: (m: LocalNostrMessage) => Promise<void>,
      pub: Pub,
    ) => {
      const id = idOf(m);
      if (id === null || busy.has(id)) return;
      busy.add(id);
      try {
        await (kv.getItem(keyOf(id)) === null ? pay(m) : pub(m, "settled"));
      } finally {
        busy.delete(id);
      }
    },
  };
};
