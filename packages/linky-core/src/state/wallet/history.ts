import type { StoredOperation } from "@linky-fit/linkshu";
import type { MessageRecord } from "@linky-fit/linksync";
import { Option } from "effect";
import { AsyncResult, Atom } from "effect/reactivity";
import { createCashuTokenId } from "../../lib/cashuTokenIdentity";
import {
  foldPaidRequests,
  receivedSatByRequestId,
} from "../../lib/paymentRequestStatus";
import {
  buildTransactionHistory,
  deriveDeclinedRequestIds,
} from "../../lib/transactionHistory";
import { asNonEmptyString } from "../../utils/validation";
import { keepUnchangedSet, sameItems } from "../../utils/structuralSharing";
import { contactRowsAtom, liveRowsAtom } from "../contacts/readModel";
import { walletReadModelAtom } from "../linkshu/readModel";
import { messageRowsAtom } from "../messages/readModel";
import { liveAtom } from "../session/live";
import {
  onchainTransfersRepositoryAtom,
  recurringPaymentsRepositoryAtom,
  transactionsRepositoryAtom,
} from "../session/store";

const NO_MESSAGES: ReadonlyArray<MessageRecord> = [];
const NO_OPERATIONS: ReadonlyArray<StoredOperation> = [];

export const transactionRecordsAtom = liveRowsAtom(
  liveAtom(
    transactionsRepositoryAtom,
    (transactions) => transactions,
    "transactions",
  ),
);

export const recurringPaymentRecordsAtom = liveRowsAtom(
  liveAtom(recurringPaymentsRepositoryAtom, (orders) => orders),
);

export const onchainTransferRecordsAtom = liveRowsAtom(
  liveAtom(onchainTransfersRepositoryAtom, (transfers) => transfers),
);

export const walletOperationsAtom = Atom.keepAlive(
  Atom.readable((get): ReadonlyArray<StoredOperation> => {
    const next =
      Option.getOrNull(AsyncResult.value(get(walletReadModelAtom)))
        ?.operations ?? NO_OPERATIONS;
    const previous = Option.getOrUndefined(
      get.self<ReadonlyArray<StoredOperation>>(),
    );
    return previous !== undefined && sameItems(previous, next)
      ? previous
      : next;
  }),
);

export const receivedSatByRequestIdAtom = Atom.keepAlive(
  Atom.readable((get) => receivedSatByRequestId(get(transactionRecordsAtom))),
);

export const declinedRequestIdsAtom = Atom.keepAlive(
  Atom.readable((get) =>
    keepUnchangedSet(
      Option.getOrUndefined(get.self<ReadonlySet<string>>()),
      deriveDeclinedRequestIds(get(messageRowsAtom) ?? NO_MESSAGES),
    ),
  ),
);

export const allTransactionsAtom = Atom.keepAlive(
  Atom.readable((get) =>
    foldPaidRequests(
      buildTransactionHistory(
        get(transactionRecordsAtom),
        get(walletOperationsAtom),
      ).transactions,
      get(receivedSatByRequestIdAtom),
    ),
  ),
);

export const transactionsByIdAtom = Atom.keepAlive(
  Atom.readable(
    (get) => new Map(get(allTransactionsAtom).map((item) => [item.id, item])),
  ),
);

export const tokenByReferenceIdAtom = Atom.keepAlive(
  Atom.readable((get) => {
    const tokens = new Map<string, string>();
    for (const operation of get(walletOperationsAtom)) {
      if (operation.tokenText !== null) {
        tokens.set(
          createCashuTokenId(operation.tokenText),
          operation.tokenText,
        );
      }
    }
    return tokens;
  }),
);

export interface HistoryContactSummary {
  id: string;
  lnAddress: string | null;
  name: string | null;
  npub: string | null;
}

const scoreContact = (contact: HistoryContactSummary): number => {
  let score = 0;
  if (contact.name) score += 4;
  if (contact.npub) score += 2;
  if (contact.lnAddress) score += 1;
  return score;
};

export const historyContactsByIdAtom = Atom.keepAlive(
  Atom.readable((get) => {
    const byId = new Map<string, HistoryContactSummary>();
    for (const row of get(contactRowsAtom)) {
      const id = asNonEmptyString(row.id);
      if (!id) continue;
      const candidate: HistoryContactSummary = {
        id,
        lnAddress: asNonEmptyString(row.lnAddress),
        name: asNonEmptyString(row.name),
        npub: asNonEmptyString(row.npub),
      };
      const existing = byId.get(id);
      if (!existing || scoreContact(candidate) >= scoreContact(existing)) {
        byId.set(id, candidate);
      }
    }
    return byId;
  }),
);
