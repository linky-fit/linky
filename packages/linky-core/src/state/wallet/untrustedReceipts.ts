import {
  type TransactionRecord,
  createIdFromString,
  transactionIdForOperation,
} from "@linky-fit/linksync";
import {
  DecodedToken,
  Proof,
  encodeToken,
  parseTokenText,
  type OperationId,
  type ProofId,
  type StoredProof,
  type TokenTransfer,
} from "@linky-fit/linkshu";
import { Option, Schema } from "effect";
import { AsyncResult, Atom } from "effect/reactivity";
import { isHiddenTestMint, normalizeMintUrl } from "../../utils/mint";
import { localMessagesAtom } from "../messages/readModel";
import { extractCashuTokenFromText, tokenProofsKey } from "../../lib/tokenText";
import {
  type LinkshuReadModel,
  walletReadModelAtom,
} from "../linkshu/readModel";
import { allowTestMintsAtom } from "../session/settings";
import { transactionRecordsAtom } from "./history";
import {
  trustedMintsAtom,
  type MintReview,
  type ReviewToken,
} from "./mintTrust";

const decode = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({
      receivedProofIds: Schema.optional(Schema.Array(Schema.String)),
      gainedTokenIds: Schema.optional(Schema.Array(Schema.String)),
      unknownContactId: Schema.optional(Schema.String),
    }),
  ),
);

const senderByTokenAtom = Atom.readable((get) => {
  const senders = new Map<string, string | null>();
  for (const message of get(localMessagesAtom)) {
    if (message.direction !== "in" || !message.contactId) continue;
    const token = extractCashuTokenFromText(message.content);
    if (!token) continue;
    const key = createIdFromString<"CashuToken">(token);
    const previous = senders.get(key);
    senders.set(
      key,
      previous === undefined || previous === message.contactId
        ? message.contactId
        : null,
    );
  }
  return senders;
});

// Older receipts saved only the hash of the re-signed token. A batch is a match only when that hash agrees.
const legacyProofIds = (
  transfer: TokenTransfer,
  gained: readonly string[],
  available: ReadonlyMap<string, StoredProof>,
) => {
  if (!gained.length) return [];
  const batches = new Map<number, StoredProof[]>();
  for (const proof of available.values()) {
    if (proof.mint !== transfer.mint || proof.unit !== transfer.unit) continue;
    const batch = batches.get(proof.createdAt) ?? [];
    batch.push(proof);
    batches.set(proof.createdAt, batch);
  }
  const memo = parseTokenText(transfer.tokenText)?.memo ?? null;
  for (const batch of batches.values()) {
    const sorted = [...batch].sort((a, b) => a.amount - b.amount);
    for (const order of [batch, sorted, [...sorted].reverse()]) {
      const [first, ...rest] = order.map(
        ({ keysetId, amount, secret, C }) =>
          new Proof({ id: keysetId, amount, secret, C }),
      );
      if (!first) continue;
      try {
        const encoded = encodeToken(
          new DecodedToken({
            mint: transfer.mint,
            unit: transfer.unit,
            memo,
            proofs: [first, ...rest],
          }),
        );
        if (gained.includes(createIdFromString<"CashuToken">(encoded)))
          return batch.map((p) => p.id);
      } catch {
        break;
      }
    }
  }
  return [];
};

// Only outputs still owned by this wallet belong to a receipt. Never substitute other funds from the same mint.
export const collectReceipts = (
  model: LinkshuReadModel | null,
  trusted: readonly string[],
  allowTest: boolean,
  transactions: () => readonly Pick<
    TransactionRecord,
    "id" | "contactId" | "detailsJson"
  >[],
  senders: () => ReadonlyMap<string, string | null>,
) => {
  const available = new Map<string, StoredProof>();
  const replacements = new Map<OperationId, ProofId[]>();
  const receipts: ReviewToken[] = [];
  const byToken = new Map<string, ReviewToken>();
  const otherFunds: ReviewToken[] = [];
  const dismissed: ReviewToken[] = [];
  const change = new Map<string, number>();
  const result = { receipts, byToken, otherFunds, dismissed, change, count: 0 };
  if (!model) return result;
  const settled = new Set<OperationId>();
  for (const op of model.operations) {
    if (op.kind === "autoswap" && op.status === "done" && op.sourceOperationId)
      settled.add(op.sourceOperationId);
    if (op.kind === "melt" && op.status === "paid") {
      settled.add(op.id);
      if (op.sourceOperationId) settled.add(op.sourceOperationId);
    }
  }
  for (const proof of model.unspentProofs) {
    if (
      proof.state === "available" &&
      !isHiddenTestMint(proof.mint, allowTest) &&
      !trusted.includes(normalizeMintUrl(proof.mint))
    ) {
      // A settled swap's remainder still belongs to the wallet, but needs no second decision.
      if (proof.sourceOperationId && settled.has(proof.sourceOperationId)) {
        const mint = normalizeMintUrl(proof.mint);
        change.set(mint, (change.get(mint) ?? 0) + proof.amount);
        continue;
      }
      available.set(proof.id, proof);
      if (proof.sourceOperationId) {
        const ids = replacements.get(proof.sourceOperationId) ?? [];
        ids.push(proof.id);
        replacements.set(proof.sourceOperationId, ids);
      }
    }
  }
  if (!available.size) return result;

  const records = new Map(transactions().map((row) => [row.id, row]));
  for (const transfer of model.transfers) {
    if (transfer.kind !== "receive" || transfer.status !== "done") continue;
    const id = transactionIdForOperation(transfer.id);
    const record = records.get(id);
    if (!record?.detailsJson) continue;
    const details = Option.getOrNull(decode(record.detailsJson));
    if (!details) continue;
    const mint = normalizeMintUrl(transfer.mint);
    const ids =
      details.receivedProofIds ??
      legacyProofIds(transfer, details.gainedTokenIds ?? [], available);
    const proofs = [...ids, ...(replacements.get(transfer.id) ?? [])].flatMap(
      (key) => {
        const proof = available.get(key);
        if (
          !proof ||
          normalizeMintUrl(proof.mint) !== mint ||
          proof.unit !== transfer.unit
        )
          return [];
        available.delete(key);
        return [proof];
      },
    );
    if (!proofs.length) continue;
    const item = {
      id: transfer.id,
      mint,
      unit: transfer.unit,
      amount: proofs.reduce((sum, p) => sum + p.amount, 0),
      proofIds: proofs.map((p) => p.id),
      swapFailed: proofs.some((p) => p.reviewSwapFailed),
      contactId:
        record.contactId ??
        senders().get(createIdFromString<"CashuToken">(transfer.tokenText)) ??
        details.unknownContactId ??
        null,
    };
    if (settled.has(transfer.id)) {
      change.set(mint, (change.get(mint) ?? 0) + item.amount);
      continue;
    }
    if (proofs.every((p) => p.reviewDismissed)) {
      dismissed.push(item);
      continue;
    }
    receipts.push(item);
    const key = tokenProofsKey(transfer.tokenText);
    if (key) byToken.set(key, item);
  }
  // Older wallets and recovered change may have no receipt linking a sender to these proofs.
  const groups = new Map<string, StoredProof[]>();
  for (const proof of available.values()) {
    const key = JSON.stringify([
      normalizeMintUrl(proof.mint),
      proof.unit,
      !!proof.reviewDismissed,
      !!proof.reviewSwapFailed,
    ]);
    const group = groups.get(key) ?? [];
    group.push(proof);
    groups.set(key, group);
  }
  for (const group of groups.values()) {
    const first = group[0];
    if (!first) continue;
    const destination = first.reviewDismissed ? dismissed : otherFunds;
    destination.push({
      id: null,
      mint: normalizeMintUrl(first.mint),
      unit: first.unit,
      contactId: null,
      amount: group.reduce((sum, p) => sum + p.amount, 0),
      proofIds: group.map((p) => p.id),
      swapFailed: !!first.reviewSwapFailed,
    });
  }
  return { ...result, count: receipts.length + otherFunds.length };
};

export const groupByMint = (payments: readonly ReviewToken[]): MintReview[] => {
  const groups = new Map<string, ReviewToken[]>();
  for (const payment of payments) {
    const group = groups.get(payment.mint) ?? [];
    group.push(payment);
    groups.set(payment.mint, group);
  }
  return Array.from(groups, ([mint, group]) => ({ mint, payments: group }));
};

export const amountsByUnit = (payments: readonly ReviewToken[]) => {
  const amounts = new Map<string, number>();
  for (const { unit, amount } of payments)
    amounts.set(unit, (amounts.get(unit) ?? 0) + amount);
  return amounts;
};

const isPayment = (a: ReviewToken, b: ReviewToken) =>
  b.id
    ? a.id === b.id
    : b.proofIds.length > 0 &&
      b.proofIds.every((id) => a.proofIds.includes(id));

/** What an open review shows now: a mint's review follows all its waiting payments, null once every payment it opened with is dismissed. */
export const currentPayments = (
  review: ReviewToken | MintReview,
  { waiting, dismissed }: Record<"waiting" | "dismissed", ReviewToken[]>,
): readonly ReviewToken[] | null => {
  const opened = "payments" in review ? review.payments : [review];
  if (
    opened.every((payment) =>
      dismissed.some((item) => isPayment(item, payment)),
    )
  )
    return null;
  if ("payments" in review) {
    const current = waiting.filter(({ mint }) => mint === review.mint);
    return current.length ? current : opened;
  }
  const current = waiting.find(
    (item) =>
      isPayment(item, review) &&
      (review.id || item.proofIds.length === review.proofIds.length),
  );
  return [
    current
      ? { ...current, contactId: current.contactId ?? review.contactId }
      : review,
  ];
};

export const untrustedReceiptsAtom = Atom.readable((get) =>
  collectReceipts(
    Option.getOrNull(AsyncResult.value(get(walletReadModelAtom))),
    get(trustedMintsAtom),
    get(allowTestMintsAtom),
    () => get(transactionRecordsAtom),
    () => get(senderByTokenAtom),
  ),
);

export const newMintPaymentCountAtom = Atom.readable(
  (get) => get(untrustedReceiptsAtom).count,
);
