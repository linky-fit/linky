import type { StoredOperation } from "@linky-fit/linkshu";
import {
  transactionIdForOperation,
  type ContactId,
  type MessageRecord,
  type TransactionId,
} from "@linky-fit/linksync";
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
  type HistoryRecord,
} from "../../lib/transactionHistory";
import { asNonEmptyString } from "../../utils/validation";
import { keepUnchangedSet, sameItems } from "../../utils/structuralSharing";
import { contactRowsAtom, liveRowsAtom } from "../contacts/readModel";
import { walletReadModelAtom } from "../linkshu/readModel";
import { messageRowsAtom } from "../messages/readModel";
import { tokenSourcesAtom } from "../messages/tokenSources";
import { liveAtom } from "../session/live";
import {
  onchainTransfersRepositoryAtom,
  recurringPaymentsRepositoryAtom,
  transactionsRepositoryAtom,
} from "../session/store";
import { missingTransactions, movedMoney } from "./missingTransactions";

const NO_MESSAGES: ReadonlyArray<MessageRecord> = [];
const NO_MISSING: ReadonlyArray<HistoryRecord> = [];
const NO_OPERATIONS: ReadonlyArray<StoredOperation> = [];

const transactionRecordsResultAtom = liveAtom(
  transactionsRepositoryAtom,
  (transactions) => transactions,
  "transactions",
);

export const transactionRecordsAtom = liveRowsAtom(
  transactionRecordsResultAtom,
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

/** Whether the rows and the operations were both read once, so an absent transaction does not exist. */
export const historyLoadedAtom = Atom.readable(
  (get) =>
    Option.isSome(AsyncResult.value(get(transactionRecordsResultAtom))) &&
    Option.isSome(AsyncResult.value(get(walletReadModelAtom))),
);

/** An operation settles a moment before its row is written, or syncs before it. */
const ROW_GRACE = "5 seconds";

const pastGraceIdsAtom = Atom.readable((get) => {
  // Not `walletOperationsAtom`: it may still be empty while the debounce takes its first value.
  const model = Option.getOrNull(AsyncResult.value(get(walletReadModelAtom)));
  return keepUnchangedSet(
    Option.getOrUndefined(get.self<ReadonlySet<TransactionId>>()),
    new Set(
      (model?.operations ?? NO_OPERATIONS)
        .filter(movedMoney)
        .map(({ id }) => transactionIdForOperation(id)),
    ),
  );
}).pipe(Atom.debounce(ROW_GRACE));

const missingTransactionsAtom = Atom.keepAlive(
  Atom.readable((get): ReadonlyArray<HistoryRecord> => {
    // Mounted only once loaded: a debounce passes its first value at once.
    if (!get(historyLoadedAtom)) return NO_MISSING;
    const pastGrace = get(pastGraceIdsAtom);
    const sources = get(tokenSourcesAtom);
    return missingTransactions(
      get(transactionRecordsAtom),
      get(walletOperationsAtom),
      (tokenId) => sources.get(tokenId) ?? null,
    ).filter(({ id }) => pastGrace.has(id));
  }),
);

export const allTransactionsAtom = Atom.keepAlive(
  Atom.readable((get) => {
    const missing = get(missingTransactionsAtom);
    const missingIds = new Set(missing.map(({ id }) => id));
    const recorded = get(transactionRecordsAtom).filter(
      ({ id }) => !missingIds.has(id),
    );
    return foldPaidRequests(
      buildTransactionHistory(
        [...recorded, ...missing],
        get(walletOperationsAtom),
      ).transactions,
      get(receivedSatByRequestIdAtom),
    );
  }),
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
  id: ContactId;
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
      const { id } = row;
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
