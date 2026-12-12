import type { StoredOperation } from "@linky-fit/linkshu";
import type { MessageRecord } from "@linky-fit/linksync";
import { createCashuTokenId } from "../../lib/cashuTokenIdentity";
import { receivedSatByRequestId } from "../../lib/paymentRequestStatus";
import {
  buildTransactionHistory,
  deriveDeclinedRequestIds,
} from "../../lib/transactionHistory";
import { keepUnchangedSet, sameItems } from "../../utils/structuralSharing";
import { asNonEmptyString as ne } from "../../utils/validation";
import { contactRowsAtom } from "../contacts/readModel";
import { walletReadModelAtom } from "../linkshu/readModel";
import { messageRowsAtom } from "../messages/readModel";
import { asyncVal, keepRead, selfOf } from "../platform";
import { liveTableAtom } from "../session/live";
import * as St from "../session/store";
const NO_MSGS: readonly MessageRecord[] = [];
const NO_OPS: readonly StoredOperation[] = [];
export const transactionRecordsAtom = liveTableAtom(
  St.transactionsRepositoryAtom,
  "transactions",
);
export const recurringPaymentRecordsAtom = liveTableAtom(
  St.recurringPaymentsRepositoryAtom,
);
export const onchainTransferRecordsAtom = liveTableAtom(
  St.onchainTransfersRepositoryAtom,
);
export const walletOperationsAtom = keepRead((get) => {
  const next = asyncVal(get(walletReadModelAtom))?.operations ?? NO_OPS;
  const prev = selfOf<readonly StoredOperation[]>(get);
  return prev !== undefined && sameItems(prev, next) ? prev : next;
});
export const receivedSatByRequestIdAtom = keepRead((get) =>
  receivedSatByRequestId(get(transactionRecordsAtom)),
);
export const declinedRequestIdsAtom = keepRead((get) =>
  keepUnchangedSet(
    selfOf<ReadonlySet<string>>(get),
    deriveDeclinedRequestIds(get(messageRowsAtom) ?? NO_MSGS),
  ),
);
export const allTransactionsAtom = keepRead(
  (get) =>
    buildTransactionHistory(
      get(transactionRecordsAtom),
      get(walletOperationsAtom),
    ).transactions,
);
export const transactionsByIdAtom = keepRead(
  (get) => new Map(get(allTransactionsAtom).map((t) => [t.id, t])),
);
export const tokenByReferenceIdAtom = keepRead((get) => {
  const m = new Map<string, string>();
  for (const op of get(walletOperationsAtom))
    if (op.tokenText !== null)
      m.set(createCashuTokenId(op.tokenText), op.tokenText);
  return m;
});
type Summary = {
  id: string;
  lnAddress: string | null;
  name: string | null;
  npub: string | null;
};
const score = (c: Summary) =>
  (c.name ? 4 : 0) + (c.npub ? 2 : 0) + (c.lnAddress ? 1 : 0);
export const historyContactsByIdAtom = keepRead((get) => {
  const byId = new Map<string, Summary>();
  for (const r of get(contactRowsAtom)) {
    const id = ne(r.id);
    if (!id) continue;
    const next: Summary = {
      id,
      lnAddress: ne(r.lnAddress),
      name: ne(r.name),
      npub: ne(r.npub),
    };
    const cur = byId.get(id);
    if (!cur || score(next) >= score(cur)) byId.set(id, next);
  }
  return byId;
});
